// Site setup (PLAN: Zero-setup on the judge's site). One click creates the app's own containers on the Atlassian site:
// the Jira project ASF for deviation issues, the service desk ASFSD (ITSM template, which brings the request types
// "Request hardware repair" and "Report broken hardware") and the Confluence space ASF. It runs as the app, through the
// `site-setup` queue, because the ITSM template takes about 18 s, longer than a resolver call may run.
//
// Resumable and idempotent: progress lives in the main lab's settings (`setup`), each step first looks for what already exists
// (the settings, then the keys ASF, ASF2, ... by name and marker) and reuses it, so a second run, a retry after a failure and a
// consumer that is started twice all end in the same three containers. It never reads, changes or deletes a project or space
// it did not create: other apps share the demo site.
import { getStore } from '../../store';
import type { Store } from '../../store/store';
import { AppError } from '../../domain/result';
import type { LabSettings } from '../../domain/types';
import { getAtlassian, path, type AtlassianClient, type AtlassianResponse } from '../../adapters/atlassian/client';
import { ensureMainLab, patchSettings, publicSettings, syncIntegrationSettings, type StoredSettings } from './labs';
import { clearSiteChecks } from './checks';

export const SETUP_NAMES = {
  project: { key: 'ASF', name: 'Asfound Lab Quality' },
  serviceDesk: { key: 'ASFSD', name: 'Asfound Lab Equipment Service' },
  space: { key: 'ASF', name: 'Asfound Lab Quality' },
} as const;

const JIRA_TEMPLATES: [string, string][] = [
  ['software', 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic'],
  ['business', 'com.atlassian.jira-core-project-templates:jira-core-simplified-task-tracking'],
];
const DESK_TEMPLATES: [string, string][] = [
  ['service_desk', 'com.atlassian.servicedesk:simplified-it-service-management'],
  ['service_desk', 'com.atlassian.servicedesk:simplified-general-service-desk'],
];
const REQUEST_TYPE_PREFERENCE = [/request hardware repair/i, /report broken hardware/i, /repair|broken|fault|hardware|equipment/i];
const MAX_KEY_TRIES = 9;
const STALE_AFTER_MS = 150_000;

export type StepId = 'project' | 'issueType' | 'serviceDesk' | 'requestType' | 'space';
export type StepStatus = 'pending' | 'working' | 'done' | 'failed' | 'skipped';

export interface StepState {
  id: StepId;
  label: string;
  status: StepStatus;
  /** True when this run created it, false when it was already there and is reused. */
  created?: boolean;
  /** What was created or reused, for the person to see: ASF, ASFSD, a request type name. */
  key?: string;
  name?: string;
  message?: string;
  errorCode?: string;
  retryable?: boolean;
}

export interface SetupState {
  runId: string | null;
  status: 'idle' | 'queued' | 'running' | 'done' | 'failed';
  startedAt: string | null;
  updatedAt: string | null;
  startedBy: string | null;
  steps: StepState[];
}

const LABELS: Record<StepId, string> = {
  project: 'Jira project for deviation issues',
  issueType: 'Issue type for owner issues',
  serviceDesk: 'Service desk for repair requests',
  requestType: 'Request type for repairs',
  space: 'Confluence space for reports',
};
const ORDER: StepId[] = ['project', 'issueType', 'serviceDesk', 'requestType', 'space'];
/** A step that needs another one's result is skipped when that one failed. */
const REQUIRES: Partial<Record<StepId, StepId>> = { issueType: 'project', requestType: 'serviceDesk' };

const freshSteps = (): StepState[] => ORDER.map((id) => ({ id, label: LABELS[id], status: 'pending' }));
export const idleSetup = (): SetupState => ({ runId: null, status: 'idle', startedAt: null, updatedAt: null, startedBy: null, steps: freshSteps() });

// ---------------------------------------------------------------- state

export async function getSetupState(store: Store): Promise<SetupState> {
  const lab = await store.getLab('main');
  const raw = lab ? (lab.settings as StoredSettings).setup : undefined;
  if (!raw || typeof raw !== 'object') return idleSetup();
  const s = raw as SetupState;
  // A run whose worker died leaves "running" behind; after a while it counts as failed so the person can start again.
  if ((s.status === 'queued' || s.status === 'running') && s.updatedAt && Date.now() - Date.parse(s.updatedAt) > STALE_AFTER_MS) {
    return { ...s, status: 'failed', steps: s.steps.map((x) => (x.status === 'working' ? { ...x, status: 'failed', message: 'The setup stopped before this step finished.', errorCode: 'interrupted', retryable: true } : x)) };
  }
  return s;
}

async function saveState(store: Store, state: SetupState, extra?: (s: StoredSettings) => StoredSettings): Promise<void> {
  state.updatedAt = new Date().toISOString();
  await patchSettings(store, 'main', (cur) => {
    const next = extra ? extra({ ...cur }) : { ...cur };
    next.setup = state;
    return next;
  });
}

// ---------------------------------------------------------------- queue

export type Enqueue = (runId: string) => Promise<void>;
let enqueue: Enqueue = async (runId) => {
  const { Queue } = await import('@forge/events');
  await new Queue({ key: 'site-setup' }).push({ body: { runId } });
};
/** Tests and the judge path run the consumer in process instead of through the Forge queue. */
export function setSetupEnqueuer(fn: Enqueue) { enqueue = fn; }

/** The "Set up Asfound on this site" click. Returns at once with the state; the queue consumer does the work. */
export async function startSetup(store: Store, accountId: string | null, now: Date = new Date()): Promise<SetupState> {
  await ensureMainLab(store);
  const current = await getSetupState(store);
  if (current.status === 'queued' || current.status === 'running') return current; // a double click joins the run in progress
  const runId = `setup-${globalThis.crypto.randomUUID()}`;
  const state: SetupState = { runId, status: 'queued', startedAt: now.toISOString(), updatedAt: now.toISOString(), startedBy: accountId, steps: freshSteps() };
  await saveState(store, state);
  try {
    await enqueue(runId);
  } catch (e) {
    console.error('[site-setup] could not queue', e);
    state.status = 'failed';
    state.steps[0] = { ...state.steps[0], status: 'failed', message: 'Setup could not be started. Try again.', errorCode: 'queue_unavailable', retryable: true };
    await saveState(store, state);
  }
  return state;
}

/** Queue consumer (manifest function runSiteSetup). */
export async function runSiteSetup(event: { body?: unknown }): Promise<void> {
  const runId = (event?.body as { runId?: unknown } | undefined)?.runId;
  if (typeof runId !== 'string') { console.log('[site-setup] event without a run id'); return; }
  await runSetup({ store: await getStore(), client: getAtlassian(), runId });
}

// ---------------------------------------------------------------- the run

export interface SetupDeps {
  store: Store;
  client: AtlassianClient;
  runId: string;
  sleep?: (ms: number) => Promise<void>;
}

class StepError extends Error {
  constructor(public code: string, message: string, public retryable = false) { super(message); }
}

interface Ctx extends SetupDeps { sleep: (ms: number) => Promise<void>; state: SetupState }

export async function runSetup(deps: SetupDeps): Promise<SetupState> {
  const { store } = deps;
  const state = await getSetupState(store);
  if (state.runId !== deps.runId) return state; // an old event for an older run
  if (state.status === 'done') return state;
  const ctx: Ctx = { ...deps, sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), state };
  state.status = 'running';
  await saveState(store, state);

  const impl: Record<StepId, (c: Ctx, step: StepState) => Promise<void>> = {
    project: stepProject, issueType: stepIssueType, serviceDesk: stepServiceDesk, requestType: stepRequestType, space: stepSpace,
  };
  for (const id of ORDER) {
    const step = state.steps.find((s) => s.id === id)!;
    if (step.status === 'done' || step.status === 'skipped') continue;
    const needs = REQUIRES[id];
    if (needs && state.steps.find((s) => s.id === needs)!.status === 'failed') {
      Object.assign(step, { status: 'skipped', message: `Waiting for "${LABELS[needs].toLowerCase()}" to work first.`, errorCode: 'dependency_failed', retryable: true });
      await saveState(store, state);
      continue;
    }
    Object.assign(step, { status: 'working', message: undefined, errorCode: undefined, retryable: undefined });
    await saveState(store, state);
    try {
      await impl[id](ctx, step);
      if (step.status === 'working') step.status = 'done';
    } catch (e) {
      const se = e instanceof StepError ? e : new StepError('unexpected', 'Something unexpected stopped this step. Try again.', true);
      if (!(e instanceof StepError)) console.error('[site-setup] step', id, e);
      Object.assign(step, { status: 'failed', message: se.message, errorCode: se.code, retryable: se.retryable });
    }
    await saveState(store, state);
  }

  const failed = state.steps.some((s) => s.status === 'failed' || (s.status === 'skipped' && s.errorCode === 'dependency_failed'));
  state.status = failed ? 'failed' : 'done';
  await saveState(store, state);
  await syncIntegrationSettings(store);
  clearSiteChecks();
  return state;
}

// ---------------------------------------------------------------- Atlassian calls

async function call<T = any>(c: Ctx, product: 'jira' | 'confluence', method: 'GET' | 'POST' | 'PUT', p: string, body?: unknown): Promise<AtlassianResponse<T>> {
  let last: AtlassianResponse<T> | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    last = await c.client.request<T>({ product, as: 'app', method, path: p, body });
    if (last.status !== 429 && last.status < 500) return last;
    await c.sleep(Math.min((last.retryAfterSeconds ?? 2 ** attempt) * 1000, 10_000));
  }
  return last!;
}

function describe(r: AtlassianResponse<any>): string {
  const j = r.json;
  const parts: string[] = [];
  if (Array.isArray(j?.errorMessages)) parts.push(...j.errorMessages);
  if (j?.errors && typeof j.errors === 'object') parts.push(...Object.values(j.errors).map(String));
  if (typeof j?.message === 'string') parts.push(j.message);
  if (Array.isArray(j?.errors)) parts.push(...j.errors.map((x: any) => x?.title ?? x?.message ?? '').filter(Boolean));
  return parts.filter(Boolean).join(' ').slice(0, 300);
}

function failure(what: string, r: AtlassianResponse<any>): StepError {
  if (r.status === 401 || r.status === 403) {
    return new StepError('no_permission', `Atlassian did not allow Asfound to ${what} (status ${r.status}). A site admin can create it by hand and pick it in Settings.`);
  }
  if (r.status === 429 || r.status >= 500) return new StepError('atlassian_busy', `Atlassian was busy while Asfound tried to ${what}. Try again in a minute.`, true);
  const detail = describe(r);
  return new StepError('atlassian_rejected', `Atlassian refused to ${what}${detail ? `: ${detail}` : ` (status ${r.status})`}.`);
}

const keyCandidates = (base: string) => [base, ...Array.from({ length: MAX_KEY_TRIES - 1 }, (_, i) => `${base}${i + 2}`)];

async function appAccountId(c: Ctx): Promise<string> {
  const me = await call<{ accountId?: string }>(c, 'jira', 'GET', path`/rest/api/3/myself`);
  if (me.status !== 200 || !me.json?.accountId) throw failure('find its own user', me);
  return me.json.accountId;
}

// ---------------------------------------------------------------- Jira project and service desk

interface Container { id: string; key: string; created: boolean }

/** Reuse a project we made earlier (named like ours, or carrying our marker), else create one on the first free key. */
async function ensureJiraProject(c: Ctx, spec: { key: string; name: string }, templates: [string, string][], preferred: string | undefined, kind: string): Promise<Container> {
  const isOurs = async (p: any) => {
    if (p?.name === spec.name) return true;
    const prop = await call(c, 'jira', 'GET', path`/rest/api/3/project/${p.key}/properties/asfound`);
    return prop.status === 200;
  };
  if (preferred) { // what the settings already point at (also a project the admin picked by hand)
    const r = await call<any>(c, 'jira', 'GET', path`/rest/api/3/project/${preferred}`);
    if (r.status === 200 && r.json) return { id: String(r.json.id), key: String(r.json.key), created: false };
    if (r.status !== 404) throw failure(`look up the ${kind}`, r);
  }
  let leadAccountId: string | null = null;
  for (const key of keyCandidates(spec.key)) {
    const r = await call<any>(c, 'jira', 'GET', path`/rest/api/3/project/${key}`);
    if (r.status === 200 && r.json) {
      if (await isOurs(r.json)) return { id: String(r.json.id), key, created: false };
      continue; // someone else's project holds this key
    }
    if (r.status !== 404) throw failure(`look up the ${kind}`, r);
    leadAccountId ??= await appAccountId(c);
    let lastErr: AtlassianResponse<any> | null = null;
    let keyTaken = false;
    for (const [projectTypeKey, projectTemplateKey] of templates) {
      const made = await call<any>(c, 'jira', 'POST', '/rest/api/3/project', {
        key, name: spec.name, projectTypeKey, projectTemplateKey, leadAccountId, assigneeType: 'UNASSIGNED',
        description: 'Created by Asfound for calibration deviations. Safe to leave as it is.',
      });
      if (made.status === 200 || made.status === 201) {
        await call(c, 'jira', 'PUT', path`/rest/api/3/project/${key}/properties/asfound`, { v: 1, kind });
        return { id: String(made.json?.id), key, created: true };
      }
      lastErr = made;
      const msg = describe(made);
      if (made.status === 400 && /key/i.test(msg) && !/template/i.test(msg)) { keyTaken = true; break; } // key used by a project this app cannot see
      if (made.status === 401 || made.status === 403) throw failure(`create the ${kind}`, made);
    }
    if (!keyTaken) throw failure(`create the ${kind}`, lastErr!);
  }
  throw new StepError('no_free_key', `Every key from ${spec.key} to ${spec.key}${MAX_KEY_TRIES} is taken on this site. Create the ${kind} by hand and pick it in Settings.`);
}

async function stepProject(c: Ctx, step: StepState): Promise<void> {
  const lab = (await c.store.getLab('main'))!;
  const have = (lab.settings as StoredSettings).jiraProjectKey;
  const p = await ensureJiraProject(c, SETUP_NAMES.project, JIRA_TEMPLATES, have, 'Jira project');
  await patchSettings(c.store, 'main', (s) => ({ ...s, jiraProjectId: p.id, jiraProjectKey: p.key }));
  Object.assign(step, { created: p.created, key: p.key, name: SETUP_NAMES.project.name, message: p.created ? `Created project ${p.key}.` : `Using project ${p.key}.` });
}

async function stepIssueType(c: Ctx, step: StepState): Promise<void> {
  const s = (await c.store.getLab('main'))!.settings as StoredSettings;
  if (!s.jiraProjectId) throw new StepError('dependency_failed', 'The Jira project is not ready yet.', true);
  let types: any[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await call<any>(c, 'jira', 'GET', path`/rest/api/3/issue/createmeta/${s.jiraProjectId}/issuetypes`);
    if (r.status !== 200) throw failure('read the issue types of the project', r);
    types = (r.json?.issueTypes ?? r.json?.values ?? []).filter((t: any) => !t.subtask);
    if (types.length) break;
    await c.sleep(2000);
  }
  if (!types.length) throw new StepError('no_issue_type', 'The project has no issue type that can hold an owner issue.', true);
  if (s.issueTypeId && types.some((t) => String(t.id) === s.issueTypeId)) {
    const kept = types.find((t) => String(t.id) === s.issueTypeId);
    Object.assign(step, { created: false, key: String(kept.name), message: `Using issue type ${kept.name}.` });
    return;
  }
  const pick = types.find((t) => /^task$/i.test(t.name)) ?? types[0];
  await patchSettings(c.store, 'main', (cur) => ({ ...cur, issueTypeId: String(pick.id) }));
  Object.assign(step, { created: false, key: String(pick.name), message: `Using issue type ${pick.name}.` });
}

async function findDesk(c: Ctx, projectKey: string): Promise<{ id: string; projectKey: string } | null> {
  for (let start = 0, page = 0; page < 20; page++) {
    const r = await call<any>(c, 'jira', 'GET', `/rest/servicedeskapi/servicedesk?limit=50&start=${start}`);
    if (r.status !== 200) throw failure('list the service desks', r);
    const hit = (r.json?.values ?? []).find((d: any) => d.projectKey === projectKey);
    if (hit) return { id: String(hit.id), projectKey };
    if (r.json?.isLastPage !== false) return null;
    start += 50;
  }
  return null;
}

async function stepServiceDesk(c: Ctx, step: StepState): Promise<void> {
  const s = (await c.store.getLab('main'))!.settings as StoredSettings;
  if (s.serviceDeskId && s.serviceDeskProjectKey) { // reuse what is saved, but only while it still exists
    const r = await call<any>(c, 'jira', 'GET', path`/rest/servicedeskapi/servicedesk/${s.serviceDeskId}`);
    if (r.status === 200) {
      Object.assign(step, { created: false, key: s.serviceDeskProjectKey, name: String(r.json?.projectName ?? ''), message: `Using service desk ${s.serviceDeskProjectKey}.` });
      return;
    }
    if (r.status !== 404) throw failure('look up the service desk', r);
  }
  const p = await ensureJiraProject(c, SETUP_NAMES.serviceDesk, DESK_TEMPLATES, s.serviceDeskProjectKey, 'service desk');
  let desk = await findDesk(c, p.key);
  for (let attempt = 0; !desk && attempt < 8; attempt++) { await c.sleep(2500); desk = await findDesk(c, p.key); } // the desk registers a moment after the project
  if (!desk) throw new StepError('desk_not_ready', `The project ${p.key} exists but is not a service desk yet. Try again in a minute.`, true);
  await patchSettings(c.store, 'main', (cur) => ({ ...cur, serviceDeskId: desk!.id, serviceDeskProjectKey: p.key }));
  Object.assign(step, { created: p.created, key: p.key, name: SETUP_NAMES.serviceDesk.name, message: p.created ? `Created service desk ${p.key}.` : `Using service desk ${p.key}.` });
}

/** Required fields other than summary and description cannot be filled from a deviation, so such a request type is unusable. */
export function unusableFields(fields: { fieldId: string; required: boolean }[]): string[] {
  return fields.filter((f) => f.required && f.fieldId !== 'summary' && f.fieldId !== 'description').map((f) => f.fieldId);
}

async function stepRequestType(c: Ctx, step: StepState): Promise<void> {
  const s = (await c.store.getLab('main'))!.settings as StoredSettings;
  if (!s.serviceDeskId) throw new StepError('dependency_failed', 'The service desk is not ready yet.', true);
  let types: any[] = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await call<any>(c, 'jira', 'GET', path`/rest/servicedeskapi/servicedesk/${s.serviceDeskId}/requesttype?limit=100`);
    if (r.status !== 200) throw failure('list the request types', r);
    types = r.json?.values ?? [];
    if (types.length) break;
    await c.sleep(2500); // the template fills in its request types shortly after the desk exists
  }
  if (!types.length) throw new StepError('no_request_types', 'The service desk has no request types yet. Try again in a minute.', true);
  const ordered = [
    ...(s.requestTypeId ? types.filter((t) => String(t.id) === s.requestTypeId) : []),
    ...REQUEST_TYPE_PREFERENCE.flatMap((re) => types.filter((t) => re.test(String(t.name)))),
  ].filter((t, i, a) => a.findIndex((x) => x.id === t.id) === i);
  for (const t of ordered) {
    const f = await call<any>(c, 'jira', 'GET', path`/rest/servicedeskapi/servicedesk/${s.serviceDeskId}/requesttype/${t.id}/field`);
    if (f.status !== 200) throw failure('read the fields of the request type', f);
    if (unusableFields(f.json?.requestTypeFields ?? []).length) continue;
    const kept = s.requestTypeId === String(t.id);
    await patchSettings(c.store, 'main', (cur) => ({ ...cur, requestTypeId: String(t.id) }));
    Object.assign(step, { created: false, key: String(t.id), name: String(t.name), message: `${kept ? 'Using' : 'Chose'} request type "${t.name}".` });
    return;
  }
  throw new StepError('request_type_fields', 'None of the request types on the service desk can be filled with a summary and a description alone. Pick one in Settings.');
}

// ---------------------------------------------------------------- Confluence space

async function spaceByKey(c: Ctx, key: string): Promise<AtlassianResponse<any>> {
  return call<any>(c, 'confluence', 'GET', path`/wiki/api/v2/spaces?keys=${key}`);
}

async function stepSpace(c: Ctx, step: StepState): Promise<void> {
  const s = (await c.store.getLab('main'))!.settings as StoredSettings;
  const notConnected = (r: AtlassianResponse<any>) => r.status === 401 || r.status === 403 || r.status === 404;
  const skip = () => {
    Object.assign(step, { status: 'skipped', message: 'Confluence is not connected to this site yet. Connect it, then run the setup again to get the report space.', errorCode: 'confluence_not_connected', retryable: true });
  };
  let probe: AtlassianResponse<any>;
  try { probe = await spaceByKey(c, s.confluenceSpaceKey ?? SETUP_NAMES.space.key); } catch { skip(); return; }
  if (notConnected(probe)) { skip(); return; }
  if (probe.status !== 200) throw failure('look up the Confluence space', probe);

  if (s.confluenceSpaceKey) {
    const hit = probe.json?.results?.[0];
    if (hit) { // saved earlier, or picked by the admin: reuse
      await patchSettings(c.store, 'main', (cur) => ({ ...cur, confluenceSpaceId: String(hit.id), confluenceSpaceKey: String(hit.key) }));
      Object.assign(step, { created: false, key: String(hit.key), name: String(hit.name ?? ''), message: `Using space ${hit.key}.` });
      return;
    }
  }
  for (const key of keyCandidates(SETUP_NAMES.space.key)) {
    const r = key === (s.confluenceSpaceKey ?? SETUP_NAMES.space.key) && !s.confluenceSpaceKey ? probe : await spaceByKey(c, key);
    if (r.status !== 200) throw failure('look up the Confluence space', r);
    const hit = r.json?.results?.[0];
    if (hit) {
      if (hit.name !== SETUP_NAMES.space.name) continue; // someone else's space holds this key
      await patchSettings(c.store, 'main', (cur) => ({ ...cur, confluenceSpaceId: String(hit.id), confluenceSpaceKey: String(hit.key) }));
      Object.assign(step, { created: false, key: String(hit.key), name: String(hit.name), message: `Using space ${hit.key}.` });
      return;
    }
    let made = await call<any>(c, 'confluence', 'POST', '/wiki/api/v2/spaces', { key, name: SETUP_NAMES.space.name, description: { plain: { value: 'Impact reports and audit pages written by Asfound.', representation: 'plain' } } });
    if (made.status !== 200 && made.status !== 201) made = await call<any>(c, 'confluence', 'POST', '/wiki/rest/api/space', { key, name: SETUP_NAMES.space.name });
    if (made.status !== 200 && made.status !== 201) {
      if (made.status === 400 && /key/i.test(describe(made))) continue;
      throw failure('create the Confluence space', made);
    }
    let id = made.json?.id !== undefined ? String(made.json.id) : '';
    if (!/^\d+$/.test(id) || id.length < 5) { // the v1 answer carries a different id: ask for the v2 id by key
      const again = await spaceByKey(c, key);
      id = String(again.json?.results?.[0]?.id ?? id);
    }
    await patchSettings(c.store, 'main', (cur) => ({ ...cur, confluenceSpaceId: id, confluenceSpaceKey: key }));
    Object.assign(step, { created: true, key, name: SETUP_NAMES.space.name, message: `Created space ${key}.` });
    return;
  }
  throw new StepError('no_free_key', `Every space key from ASF to ASF${MAX_KEY_TRIES} is taken on this site. Create the space by hand and pick it in Settings.`);
}

/** For callers that need the saved result without the progress details. */
export async function savedIntegration(store: Store): Promise<LabSettings> {
  const lab = await ensureMainLab(store);
  return publicSettings(lab.settings as StoredSettings);
}

export { AppError };
