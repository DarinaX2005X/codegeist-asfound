// deviation.advance and deviation.retry (PLAN impact mechanism step 8d, failure table). Each advance claims at most one
// artifact (lease 60 s), looks it up before creating, creates it only when missing, reads it back and stores key + URL, or
// a readable failure. Rate limits and 5xx leave it pending for the next advance; nothing is ever shown as created unless
// it was read back.
import { STATUS_MACRO_KEY } from '../../domain/forge-keys';
import { AppError } from '../../domain/result';
import type { Artifact, AsfoundIssueProperty, Deviation, LabId } from '../../domain/types';
import type { Store } from '../../store/store';
import { getAtlassian, type AtlassianClient } from '../../adapters/atlassian/client';
import {
  adfBullets, adfDoc, adfHeading, adfPara, adfText, createIssue, findIssueByOpKey, findOwnProject, pickIssueType, readBackIssue,
  setIssueProperty, addLabels, strong, type Adf, type StepResult,
} from '../../adapters/atlassian/jira';
import { createRequest, extraRequiredFields, findOwnServiceDesk, pickRequestType, readBackRequest } from '../../adapters/atlassian/jsm';
import { findOwnSpace, upsertReportPage, type PageProperty } from '../../adapters/atlassian/confluence';
import { buildClosureVersion, buildImpactReport, type ReportLab } from '../../report';
import { dateTime } from '../../report/format';
import { loadDeviationContext, methodName, personName, type Actor, type DeviationContext } from './context';
import { failureHeadline, failureShort, runLine } from './text';
import { allRuns } from './open';
import { sleep } from '../evidence/util';

const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 8;

export interface AdvanceResult { deviation: Deviation; artifacts: Artifact[]; done: boolean }
export interface AdvanceOptions { client?: AtlassianClient; wait?: (ms: number) => Promise<void> }

const labels = (ctx: DeviationContext) => (ctx.lab.isSample ? ['asfound', 'asfound-sample'] : ['asfound']);
const samplePrefix = (ctx: DeviationContext) => (ctx.lab.isSample ? '[Sample lab] ' : '');

export async function advance(store: Store, labId: LabId, deviationId: string, actor: Actor, now: string, opts: AdvanceOptions = {}): Promise<AdvanceResult> {
  if (!deviationId) throw new AppError('invalid_input', 'Which deviation?', { field: 'deviationId' });
  const dev0 = await store.getDeviation(labId, deviationId);
  if (!dev0) throw new AppError('not_found', 'This deviation does not exist in this lab.', { field: 'deviationId' });
  const claimed = await store.claimNextArtifact(labId, deviationId, now, new Date(Date.parse(now) + LEASE_MS).toISOString());
  if (claimed) {
    const ctx = await loadDeviationContext(store, labId, deviationId);
    let result: StepResult;
    try {
      result = await processArtifact(ctx, claimed, actor, opts);
    } catch (e) {
      // Network failure or an unexpected answer: keep it pending, count the attempt.
      result = { ok: false, retry: true, message: `The call did not finish (${e instanceof Error ? e.message.slice(0, 160) : 'unknown error'}); Asfound will try again.` };
      console.error('[deviation.advance]', claimed.opKey, e);
    }
    await finish(store, labId, claimed, result, now, opts);
  }
  const artifacts = await store.listArtifacts(labId, deviationId);
  const done = !artifacts.some((a) => a.status === 'pending' || a.status === 'working');
  let deviation = (await store.getDeviation(labId, deviationId))!;
  if (done && deviation.status === 'opening') deviation = (await store.updateDeviationStatus(labId, deviationId, { status: 'open' }, deviation.rowVersion)) ?? (await store.getDeviation(labId, deviationId))!;
  return { deviation, artifacts, done };
}

async function finish(store: Store, labId: LabId, a: Artifact, r: StepResult, now: string, opts: AdvanceOptions) {
  if (r.ok) {
    await store.finishArtifact(labId, a.id, { status: 'created', externalKey: r.key, externalId: r.id || null, url: r.url || null, errorCode: null, errorMessage: null }, now);
    return;
  }
  if (r.retry) {
    if (a.attempts >= MAX_ATTEMPTS) {
      await store.finishArtifact(labId, a.id, { status: 'failed', errorCode: 'atlassian_unavailable', errorMessage: `${r.message} It failed ${a.attempts} times in a row; press Retry when the site answers again.` }, now);
      return;
    }
    // Honour a short Retry-After here; a long one leaves it pending for the next advance.
    if (r.retryAfterSeconds && r.retryAfterSeconds <= 3) await (opts.wait ?? sleep)(r.retryAfterSeconds * 1000);
    await store.finishArtifact(labId, a.id, { status: 'pending', errorCode: 'retry_later', errorMessage: r.message }, now);
    return;
  }
  await store.finishArtifact(labId, a.id, { status: 'failed', errorCode: r.code, errorMessage: r.message }, now);
}

export async function retryArtifact(store: Store, labId: LabId, artifactId: string, now: string): Promise<Artifact> {
  if (!artifactId) throw new AppError('invalid_input', 'Which item should be retried?', { field: 'artifactId' });
  const a = await store.getArtifact(labId, artifactId);
  if (!a) throw new AppError('not_found', 'This item does not exist.', { field: 'artifactId' });
  if (a.status !== 'failed') return a; // created stays created; pending or working is already on its way
  if (a.deviationId) {
    const dev = await store.getDeviation(labId, a.deviationId);
    if (dev?.status === 'closed') throw new AppError('forbidden', 'This deviation is closed; its record can no longer change.');
    if (dev?.status === 'open') await store.updateDeviationStatus(labId, dev.id, { status: 'opening' }, dev.rowVersion);
  }
  return (await store.finishArtifact(labId, a.id, { status: 'pending', errorCode: null, errorMessage: null }, now)) ?? a;
}

// ---- One artifact

export function processArtifact(ctx: DeviationContext, a: Artifact, actor: Actor, opts: AdvanceOptions): Promise<StepResult> {
  const client = opts.client ?? getAtlassian();
  switch (a.kind) {
    case 'owner_issue': return ownerIssue(ctx, a, actor, client, opts);
    case 'jsm_request': return serviceRequest(ctx, a, actor, client, opts);
    case 'confluence_report': return reportPage(ctx, a, actor, client);
    default: return Promise.resolve({ ok: false, retry: false, code: 'unsupported', message: `${a.kind} is not created by a deviation.` });
  }
}

const property = (ctx: DeviationContext, a: Artifact): AsfoundIssueProperty => ({
  v: 1, labId: ctx.lab.id, deviationId: ctx.deviation.id, opKey: a.opKey, kind: a.kind,
  ...(a.ownerId ? { ownerId: a.ownerId } : {}), ...(a.projectKey ? { projectKey: a.projectKey } : {}),
});

async function lookup(client: AtlassianClient, actor: Actor, a: Artifact, opts: AdvanceOptions) {
  // First attempt: one look. A repeat may follow a create whose answer was lost: give the index its ~1.5 s.
  return findIssueByOpKey(client, actor.as, a.opKey, { tries: a.attempts > 1 ? 3 : 1, wait: opts.wait });
}

function ownerIssueBody(ctx: DeviationContext, a: Artifact): { summary: string; description: Adf } {
  const runs = allRuns(ctx.assessment).filter((r) => r.ownerId === a.ownerId && r.projectKey === a.projectKey);
  const affected = runs.filter((r) => r.verdict === 'affected');
  const cleared = runs.filter((r) => r.verdict === 'cleared');
  const tz = ctx.lab.timeZone;
  const owner = personName(ctx, a.ownerId);
  const insOf = (bookingId: string) => {
    for (const l of ctx.assessment.chain?.levels ?? []) if (l.assessment?.runs.some((r) => r.bookingId === bookingId)) return l.instrumentId;
    return ctx.instrument.id;
  };
  const line = (r: typeof runs[number]) => runLine(r, ctx.instruments, insOf(r.bookingId), tz, (id) => methodName(ctx, id));
  const summary = `${samplePrefix(ctx)}${ctx.deviation.number} ${ctx.instrument.name}: ${affected.length} ${a.projectKey} run${affected.length === 1 ? '' : 's'} need a decision (${owner})`;
  const chainNote = ctx.assessment.chain && ctx.assessment.chain.levels.length > 1
    ? [adfPara(adfText(`${ctx.instrument.name} is a reference: ${ctx.assessment.chain.levels.filter((l) => l.depth > 0).map((l) => l.note).join(' ')}`))]
    : [];
  const description = adfDoc(
    adfPara(adfText(`${ctx.instrument.name} failed on ${dateTime(ctx.trigger.measuredAt, tz)}: ${failureHeadline(ctx.instrument, ctx.assessment.failures)}. Asfound checked every run in the suspect window against its method tolerance.`)),
    ...chainNote,
    adfPara(strong(`${owner}, ${a.projectKey}: ${affected.length} affected run${affected.length === 1 ? '' : 's'}.`), adfText(' Record retest, accept (with a justification) or discard for each in the Asfound panel on this issue.')),
    adfBullets(affected.map((r) => [adfText(line(r))])),
    ...(cleared.length ? [adfHeading('Your runs that were cleared', 4), adfBullets(cleared.map((r) => [adfText(line(r))]))] : []),
    adfPara(adfText(`Deviation ${ctx.deviation.number}, opened by Asfound. The instrument is locked until the deviation is closed.`)),
  );
  return { summary, description };
}

async function ownerIssue(ctx: DeviationContext, a: Artifact, actor: Actor, client: AtlassianClient, opts: AdvanceOptions): Promise<StepResult> {
  const prop = property(ctx, a);
  const found = await lookup(client, actor, a, opts);
  if (found && 'ok' in found) return found;
  if (found) return readBackIssue(client, actor.as, found.key, prop).then((r) => (r.ok ? { ...r, reused: true, url: r.url || found.url } : r));

  let projectId = ctx.settings.jiraProjectId;
  let projectKey = ctx.settings.jiraProjectKey;
  if (!projectId && !projectKey) {
    const own = await findOwnProject(client, actor.as);
    if (!own) return { ok: false, retry: false, code: 'no_project_access', message: 'No Jira project is chosen for Asfound deviations. Set up Asfound or choose a project in Settings, then retry.' };
    ({ id: projectId, key: projectKey } = own);
  }
  const issueTypeId = ctx.settings.issueTypeId ?? await pickIssueType(client, actor.as, (projectId ?? projectKey)!);
  if (!issueTypeId) return { ok: false, retry: false, code: 'no_project_access', message: `Asfound cannot create issues in ${projectKey ?? 'the chosen project'}: no issue type is available to you there. Check the project in Settings, then retry.` };
  const person = a.ownerId ? ctx.people.get(a.ownerId) : undefined;
  const { summary, description } = ownerIssueBody(ctx, a);
  const created = await createIssue(client, actor.as, {
    projectId, projectKey, issueTypeId, summary, description, labels: labels(ctx), property: prop,
    // Sample people have no Jira account: the issue goes to the person who opened the deviation, the owner's name is in the summary.
    assigneeAccountId: person?.accountId ?? (actor.as === 'user' ? actor.accountId : null),
  });
  if (!created.ok) return created;
  const back = await readBackIssue(client, actor.as, created.key, prop);
  return back.ok ? { ...back, url: back.url || created.url } : back;
}

async function serviceRequest(ctx: DeviationContext, a: Artifact, actor: Actor, client: AtlassianClient, opts: AdvanceOptions): Promise<StepResult> {
  const prop = property(ctx, a);
  const found = await lookup(client, actor, a, opts);
  if (found && 'ok' in found) return found;
  if (found) {
    const back = await readBackRequest(client, actor.as, found.key);
    return back.ok ? { ...back, reused: true, url: back.url || found.url } : back;
  }

  let serviceDeskId = ctx.settings.serviceDeskId;
  if (!serviceDeskId) {
    const own = await findOwnServiceDesk(client, actor.as);
    if (!own) return { ok: false, retry: false, code: 'no_service_desk', message: 'No service desk is set up for Asfound, so no repair request was raised. Set up Asfound or choose a service desk in Settings, then retry.' };
    serviceDeskId = own.id;
  }
  let requestTypeId = ctx.settings.requestTypeId;
  if (!requestTypeId) {
    const rt = await pickRequestType(client, actor.as, serviceDeskId);
    if (!rt) return { ok: false, retry: false, code: 'no_service_desk', message: 'The service desk has no repair request type. Choose a request type in Settings, then retry.' };
    requestTypeId = rt.id;
  }
  const extra = await extraRequiredFields(client, actor.as, serviceDeskId, requestTypeId);
  if (!Array.isArray(extra)) return extra;
  if (extra.length) return { ok: false, retry: false, code: 'request_type_fields', message: `The request type needs fields Asfound cannot fill (${extra.join(', ')}). Choose a request type that needs only a summary and description in Settings, then retry.` };

  const tz = ctx.lab.timeZone;
  const summary = `${samplePrefix(ctx)}${ctx.deviation.number}: repair and recalibrate ${ctx.instrument.name}, ${failureShort(ctx.assessment.failures)}`;
  const description = [
    `${ctx.instrument.name} failed on ${dateTime(ctx.trigger.measuredAt, tz)}: ${failureHeadline(ctx.instrument, ctx.assessment.failures)}.`,
    ctx.trigger.certificateRef ? `Certificate: ${ctx.trigger.certificateRef}.` : '',
    `The instrument is locked in the Asfound booking calendar under deviation ${ctx.deviation.number} until it is shown good again.`,
    `Please repair or adjust it and calibrate it again; record the new result in Asfound so the lock can be released.`,
  ].filter(Boolean).join('\n\n');
  const created = await createRequest(client, actor.as, { serviceDeskId, requestTypeId }, summary, description);
  if (!created.ok) return created;
  // The property makes the request findable by op key, so a retry after a lost answer does not raise a second one.
  const set = await setIssueProperty(client, actor.as, created.key, prop);
  if (!set.ok && set.retry) return set;
  await addLabels(client, actor.as, created.key, labels(ctx));
  const back = await readBackRequest(client, actor.as, created.key);
  return back.ok ? { ...back, url: back.url || created.url } : back;
}

export function reportLab(ctx: DeviationContext, actor: Actor | null, accounts: Record<string, string> = {}): ReportLab {
  const localId = typeof actor?.context?.localId === 'string' ? actor.context.localId : '';
  const m = /ari:cloud:ecosystem::extension\/([^/]+)\/([^/]+)\//.exec(localId);
  return {
    id: ctx.lab.id, name: ctx.lab.name, timeZone: ctx.lab.timeZone, isSample: ctx.lab.isSample,
    instrument: {
      id: ctx.instrument.id, name: ctx.instrument.name, model: ctx.instrument.model, serial: ctx.instrument.serial, location: ctx.instrument.location,
      parameters: ctx.instrument.parameters, checks: ctx.instrument.checks.map((c) => ({ code: c.code, name: c.name })),
    },
    people: [...ctx.people.values()].map((p) => ({ id: p.id, name: p.name, accountId: p.accountId })),
    methods: [...ctx.methods.values()].map((x) => ({ id: x.id, name: x.name, requirements: x.requirements })),
    evidence: ctx.evidence,
    bookings: ctx.bookings,
    accounts,
    now: new Date().toISOString(),
    ...(m ? { macro: { extensionId: `${m[1]}/${m[2]}/static/${STATUS_MACRO_KEY}` } } : {}),
  };
}

async function reportPage(ctx: DeviationContext, a: Artifact, actor: Actor, client: AtlassianClient): Promise<StepResult> {
  let spaceId = ctx.settings.confluenceSpaceId;
  if (!spaceId) {
    const own = await findOwnSpace(client, actor.as, ctx.settings.confluenceSpaceKey);
    if (own && 'ok' in own) return own;
    if (!own) return { ok: false, retry: false, code: 'no_space_access', message: 'No Confluence space is chosen for Asfound reports. Set up Asfound or choose a space in Settings, then retry.' };
    spaceId = own.id;
  }
  const out = buildReport(ctx, actor);
  const prop: PageProperty = { v: 1, labId: ctx.lab.id, kind: 'impact_report', deviationId: ctx.deviation.id, opKey: a.opKey };
  return upsertReportPage(client, actor.as, { spaceId, title: out.title, storage: out.storageWithoutTrace, property: prop, labels: labels(ctx) }, ctx.deviation.id.slice(-6));
}

/** The report from the stored assessment and what was created before it (owner issues, request), never from UI state. */
export function buildReport(ctx: DeviationContext, actor: Actor | null, closure = false, accounts: Record<string, string> = {}) {
  const lab = reportLab(ctx, actor, accounts);
  return closure
    ? buildClosureVersion(ctx.deviation, ctx.assessment, ctx.deviation.artifacts, lab)
    : buildImpactReport(ctx.deviation, ctx.assessment, ctx.deviation.artifacts, lab);
}
