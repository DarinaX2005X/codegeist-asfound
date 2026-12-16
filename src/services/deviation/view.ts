// What the deviation screens and the Jira issue panel read: the deviation itself (fields at top level) plus names and run
// details in `view`, so the UI never has to join ids itself.
import type { ParameterFailure, RunVerdict } from '../../domain/impact';
import type { ChainResult } from '../../domain/chain';
import { AppError } from '../../domain/result';
import type { Deviation, DeviationRun, LabId } from '../../domain/types';
import type { Store } from '../../store/store';
import { getAtlassian, type AtlassianClient } from '../../adapters/atlassian/client';
import { accountNames, readIssueProperty } from '../../adapters/atlassian/jira';
import type { Assessment } from '../evidence/assess';
import { allRuns } from './open';
import { closeBlocker } from './decide';
import type { Actor } from './context';

export interface DeviationView {
  parametersByInstrument: Record<string, import('../../domain/types').Instrument['parameters']>;
  instrument: { parameters: import('../../domain/types').Instrument['parameters']; id: string; name: string; status: string; lockReason: string | null };
  failures: ParameterFailure[];
  runs: (RunVerdict & { instrumentId: string })[];
  chain: ChainResult | null;
  people: Record<string, string>;
  projects: Record<string, string>;
  methods: Record<string, string>;
  instruments: Record<string, string>;
  accountNames: Record<string, string>;
  progress: { affected: number; decided: number; pendingArtifacts: number; failedArtifacts: number; canClose: boolean; closeBlockedReason: string | null };
  assessment: { id: string; assessedAt: string; windowStart: string | null; windowEnd: string; summary: Assessment['summary']; upcomingBookingIds: string[] } | null;
}

export type DeviationWithView = Deviation & { view: DeviationView; warnings: string[] };

function runInstrument(a: Assessment | null, bookingId: string, fallback: string): string {
  for (const l of a?.chain?.levels ?? []) if (l.assessment?.runs.some((r) => r.bookingId === bookingId)) return l.instrumentId;
  return fallback;
}

export async function deviationView(store: Store, labId: LabId, dev: Deviation, actor: Actor | null, warnings: string[] = [], client?: AtlassianClient, light = false): Promise<DeviationWithView> {
  const [assessment, instruments, people, projects, methods] = await Promise.all([
    store.getAssessment(labId, dev.assessmentId) as Promise<Assessment | null>,
    store.listInstruments(labId), store.listPeople(labId), store.listProjects(labId), store.listMethods(labId),
  ]);
  const ins = instruments.find((i) => i.id === dev.instrumentId);
  const ids = [dev.openedBy, dev.closedBy, ...dev.runs.map((r) => r.decidedBy)].filter((x): x is string => !!x);
  const names = light || !actor ? {} : await accountNames(client ?? getAtlassian(), actor.as, ids).catch(() => ({}));
  const runs = assessment ? allRuns(assessment).map((r) => ({ ...r, instrumentId: runInstrument(assessment, r.bookingId, dev.instrumentId) })) : [];
  const affected = dev.runs.filter((r) => r.verdict === 'affected');
  const blocker = closeBlocker(dev);
  return {
    ...dev,
    warnings,
    view: {
      parametersByInstrument: Object.fromEntries(instruments.map(i=>[i.id,i.parameters])),
      instrument: { parameters:ins?.parameters ?? [],id: dev.instrumentId, name: ins?.name ?? dev.instrumentId, status: ins?.status ?? 'unknown', lockReason: ins?.lockReason ?? null },
      failures: assessment?.failures ?? [],
      runs: light ? [] : runs,
      chain: light ? null : assessment?.chain ?? null,
      people: Object.fromEntries(people.map((p) => [p.id, p.name])),
      projects: Object.fromEntries(projects.map((p) => [p.key, p.name])),
      methods: Object.fromEntries(methods.map((m) => [m.id, m.name])),
      instruments: Object.fromEntries(instruments.map((i) => [i.id, i.name])),
      accountNames: names,
      progress: {
        affected: affected.length, decided: affected.filter((r) => r.disposition).length,
        pendingArtifacts: dev.artifacts.filter((a) => a.status === 'pending' || a.status === 'working').length,
        failedArtifacts: dev.artifacts.filter((a) => a.status === 'failed').length,
        canClose: blocker === null, closeBlockedReason: dev.status === 'closed' ? null : blocker,
      },
      assessment: assessment ? { id: assessment.id, assessedAt: assessment.assessedAt, windowStart: assessment.windowStart, windowEnd: assessment.windowEnd, summary: assessment.summary, upcomingBookingIds: assessment.upcomingBookingIds } : null,
    },
  };
}

export async function getDeviation(store: Store, labId: LabId, payload: { id?: unknown; deviationId?: unknown; number?: unknown }, actor: Actor | null): Promise<DeviationWithView> {
  const id = typeof payload.id === 'string' ? payload.id : typeof payload.deviationId === 'string' ? payload.deviationId : null;
  const dev = id ? await store.getDeviation(labId, id) : typeof payload.number === 'string' ? await store.getDeviationByNumber(labId, payload.number.toUpperCase()) : null;
  if (!dev) throw new AppError('not_found', 'This deviation does not exist in this lab.', { field: 'id' });
  return deviationView(store, labId, dev, actor);
}

export async function listDeviations(store: Store, labId: LabId, payload: { status?: unknown }): Promise<{ deviations: DeviationWithView[] }> {
  const status = payload.status === 'opening' || payload.status === 'open' || payload.status === 'closed' ? payload.status : undefined;
  const list = await store.listDeviations(labId, status);
  return { deviations: await Promise.all(list.map((d) => deviationView(store, labId, d, null, [], undefined, true))) };
}

/** issue.context: the deviation behind this Jira issue and the runs of its owner and project. Lab comes from the issue property. */
export async function issueContext(store: Store, context: Record<string, unknown> & { extension?: Record<string, unknown> }, payload: { issueKey?: unknown }, actor: Actor, client?: AtlassianClient) {
  const issue = (context.extension?.issue ?? {}) as { key?: string; id?: string };
  const key = issue.key ?? issue.id ?? (typeof payload.issueKey === 'string' ? payload.issueKey : null);
  if (!key) throw new AppError('invalid_input', 'Open this panel from a Jira issue.', { field: 'issueKey' });
  const prop = await readIssueProperty(client ?? getAtlassian(), actor.as, String(key));
  if (!prop) throw new AppError('not_found', 'This issue was not created by Asfound.');
  const labId: LabId = prop.labId === 'sample' ? 'sample' : 'main';
  const dev = await store.getDeviation(labId, prop.deviationId);
  if (!dev) throw new AppError('not_found', 'The deviation behind this issue no longer exists (the sample lab may have been reset).');
  const deviation = await deviationView(store, labId, dev, actor, [], client);
  const runs: DeviationRun[] = prop.kind === 'owner_issue'
    ? dev.runs.filter((r) => r.ownerId === prop.ownerId && r.projectKey === prop.projectKey)
    : dev.runs.filter((r) => r.verdict === 'affected');
  return { labId, timeZone:(await store.getLab(labId))?.timeZone ?? 'UTC', kind: prop.kind, ownerId: prop.ownerId ?? null, projectKey: prop.projectKey ?? null, deviation, runs };
}
