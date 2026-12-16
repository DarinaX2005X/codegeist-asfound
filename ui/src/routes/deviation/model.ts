// What the deviation screens read from the resolvers, and the words they show. Shared by the deviation page,
// the deviations list and the issue panel (all owned by 02.3).
// Contract: PLAN "UI ↔ backend". `deviation.get` / `deviation.close` answer with the deviation itself plus `warnings`;
// names and run details come in `view` (asked of deviation-core). Every field of `view` is read defensively: without it
// the screens fall back to ids instead of breaking.
import type { Artifact, Deviation, DeviationRun, Disposition, LabId, ParameterFailure, Reason, RunVerdict } from '@domain/types';
import { call as rawCall, type AppErrorShape, type Result } from '../../app/api';
import { ready } from './dev';

const call = async <T,>(key: string, payload: Record<string, unknown> = {}): Promise<Result<T>> => {
  await ready;
  return rawCall<T>(key, payload);
};
import { reasonSentence, paramInfo, type ParamInfo } from '../../../../src/report/text';
import { clock, date, dateTime, signedU, plusMinusU, plainU, span } from '../../../../src/report/format';
export interface DeviationView {
  instrument?: { id: string; name?: string; status?: string; lockReason?: string | null; parameters?: { key: string; label: string; unit: string; setPointUnit?: string }[] };
  failures?: ParameterFailure[];
  runs?: (RunVerdict & { instrumentId?: string })[];
  parametersByInstrument?: Record<string, NonNullable<DeviationView['instrument']>['parameters']>;
  people?: Record<string, string>;
  projects?: Record<string, string>;
  methods?: Record<string, string>;
  accountNames?: Record<string, string>;
  progress?: { affected: number; decided: number; pendingArtifacts: number; canClose: boolean; closeBlockedReason?: string | null };
  chain?: unknown;
}

export interface IssueContextAnswer {
  labId: LabId;
  kind?: string;
  timeZone?: string;
  ownerId?: string;
  projectKey?: string;
  deviation: DeviationFull;
  runs: DeviationRun[];
}

export type DeviationFull = Deviation & { warnings?: string[]; view?: DeviationView };

export interface AdvanceAnswer { deviation: DeviationFull; artifacts: Artifact[]; done: boolean }

export const DEFAULT_TZ = 'America/New_York';

export function labTimeZone(info: unknown): string {
  const lab = (info as { lab?: { timeZone?: unknown } } | null)?.lab;
  return typeof lab?.timeZone === 'string' && lab.timeZone ? lab.timeZone : DEFAULT_TZ;
}

/* ---------- calls ---------- */

export const getDeviation = (labId: LabId, id: string) => call<DeviationFull>('deviation.get', { labId, id });
export const advanceDeviation = (labId: LabId, deviationId: string) => call<AdvanceAnswer>('deviation.advance', { labId, deviationId });
export const retryArtifact = (labId: LabId, artifactId: string) => call<{ artifact: Artifact }>('deviation.retry', { labId, artifactId });
export const closeDeviation = (labId: LabId, deviationId: string, expectedVersion: number) =>
  call<DeviationFull>('deviation.close', { labId, deviationId, expectedVersion });
export const issueContext = () => call<IssueContextAnswer>('issue.context', {});
export const listDeviations =(labId: LabId) => call<DeviationFull[] | { deviations: DeviationFull[] }>('deviation.list', { labId });
export const disposeRun = (labId: LabId, p: { deviationId: string; bookingId: string; disposition: Disposition; justification?: string; expectedVersion: number }) =>
  call<{ run: DeviationRun; deviationStatus: Deviation['status'] }>('deviation.dispose', { labId, ...p });

/** `get` answers with the deviation; an older shape wrapped it in `{ deviation }`. Accept both. */
export function unwrapDeviation(data: unknown): DeviationFull {
  const d = data as { deviation?: DeviationFull } & DeviationFull;
  return d && typeof d === 'object' && d.deviation && !(d as { number?: string }).number ? d.deviation : d;
}

export function unwrapList(data: unknown): DeviationFull[] {
  if (Array.isArray(data)) return data as DeviationFull[];
  const d = (data as { deviations?: DeviationFull[] } | null)?.deviations;
  return Array.isArray(d) ? d : [];
}

/** Merge an `advance` answer into what the page holds, keeping the names `get` brought. */
export function mergeAdvance(prev: DeviationFull | null, a: AdvanceAnswer): DeviationFull {
  const next = unwrapDeviation(a.deviation) ?? prev;
  // A decision can be saved in another request while an issue is being created.
  const latest = new Map(prev?.runs?.map(r => [r.bookingId, r]));
  const runs = (next?.runs?.length ? next.runs : prev?.runs ?? []).map(r => {
    const before = latest.get(r.bookingId);
    return before && before.rowVersion > r.rowVersion ? before : r;
  });
  return {
    ...(prev ?? next),
    ...next,
    artifacts: a.artifacts?.length ? a.artifacts : next?.artifacts ?? prev?.artifacts ?? [],
    runs,
    view: { ...(prev?.view ?? {}), ...(next?.view ?? {}) },
    warnings: next?.warnings ?? prev?.warnings,
  };
}

/* ---------- names ---------- */

export function personName(d: DeviationFull, ownerId: string | null | undefined): string {
  if (!ownerId) return 'Unassigned';
  return d.view?.people?.[ownerId] ?? titleCase(ownerId);
}

export function accountName(d: DeviationFull, accountId: string | null | undefined): string | null {
  if (!accountId) return null;
  return d.view?.accountNames?.[accountId] ?? null;
}

export const projectName = (d: DeviationFull, key: string | null | undefined) => (key ? d.view?.projects?.[key] ?? null : null);
export const methodName = (d: DeviationFull, id: string | null | undefined) => (id ? d.view?.methods?.[id] ?? id : 'No method recorded');
export const instrumentName = (d: DeviationFull) => d.view?.instrument?.id ?? d.instrumentId;

function titleCase(id: string) {
  return id.replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ---------- runs ---------- */

export interface RunLine {
  run: DeviationRun;
  detail: (RunVerdict & { instrumentId?: string }) | null;
}

export function runLines(d: DeviationFull): RunLine[] {
  const byId = new Map((d.view?.runs ?? []).map((r) => [r.bookingId, r]));
  const lines = (d.runs ?? []).map((run) => ({ run, detail: byId.get(run.bookingId) ?? null }));
  const at = (l: RunLine) => (l.detail ? Date.parse(l.detail.start) : 0);
  return lines.sort((a, b) => at(a) - at(b) || a.run.bookingId.localeCompare(b.run.bookingId));
}

export function groupByOwner(lines: RunLine[]): { ownerId: string; projectKey: string; lines: RunLine[] }[] {
  const out = new Map<string, { ownerId: string; projectKey: string; lines: RunLine[] }>();
  for (const l of lines) {
    const k = `${l.run.ownerId}|${l.run.projectKey}`;
    if (!out.has(k)) out.set(k, { ownerId: l.run.ownerId, projectKey: l.run.projectKey, lines: [] });
    out.get(k)!.lines.push(l);
  }
  return [...out.values()];
}

export const affectedOf = (d: DeviationFull) => (d.runs ?? []).filter((r) => r.verdict === 'affected');
export const decidedOf = (d: DeviationFull) => affectedOf(d).filter((r) => r.disposition);

/* ---------- words ---------- */

export const dispositionWord: Record<Disposition, string> = {
  retest: 'Retest',
  accept: 'Accept with justification',
  discard: 'Discard result',
};
export const dispositionShort: Record<Disposition, string> = { retest: 'Retest', accept: 'Accept', discard: 'Discard' };

export function paramFor(d: DeviationFull, key: string, instrumentId = instrumentName(d)): ParamInfo {
  const p = (d.view?.parametersByInstrument?.[instrumentId] ?? d.view?.instrument?.parameters)?.find((x) => x.key === key);
  if (p) return paramInfo({ key: p.key, label: p.label, unit: p.unit, setPointUnit: p.setPointUnit, points: [], acceptanceLimit: 0 });
  const f = d.view?.failures?.find((x) => x.parameterKey === key);
  return paramInfo(f ? { key, label: f.label, unit: f.unit, points: [], acceptanceLimit: f.acceptanceLimit } : undefined);
}

/** The full sentence a QA reviewer could paste (same words as the report). */
export function reasonText(d: DeviationFull, reasons: Reason[], instrumentId?: string): string {
  return nb(reasons.map((r) => reasonSentence(r, paramFor(d, r.parameterKey, instrumentId))).filter(Boolean).join(' '));
}

/** The report's thin space may break a line between a value and its unit; on screen it must not. */
export const nb = (s: string) => s.replace(/ /g, ' ');

/** The short form for a row: "+1.4 °C at 40 °C, method allows ±1.0 °C". */
export function reasonShort(d: DeviationFull, r: Reason | undefined): string {
  return nb(reasonShortRaw(d, r));
}

function reasonShortRaw(d: DeviationFull, r: Reason | undefined): string {
  if (!r) return '';
  const pi = paramFor(d, r.parameterKey);
  const err = r.error !== undefined ? signedU(r.error, r.unit) : null;
  const tol = r.tolerance !== undefined ? plusMinusU(r.tolerance, r.unit) : null;
  const at = r.setPoint === null || r.setPoint === undefined ? 'set point not recorded' : `at ${plainU(r.setPoint, pi.pointUnit)}`;
  switch (r.code) {
    case 'exceeds_tolerance': return `${err} ${at}, method allows ${tol}`;
    case 'within_tolerance': return r.pointFailed ? `Method allows ${tol}, wider than ${err}` : `${err} ${at}, within ${tol}`;
    case 'not_used_by_method': return `Method does not use the ${pi.label.toLowerCase()}`;
    case 'set_point_proven_good': return `${r.setPoint ?? ''} ${pi.pointUnit} proven good after this run`.trim();
    case 'no_requirement_on_record': return 'No tolerance on record for this method';
    case 'no_method_recorded': return 'No method recorded for this run';
    case 'failure_without_values': return 'Failure recorded without values';
    default: return '';
  }
}

/** "Column oven temperature read +1.4 °C at 40 °C, outside ±1.0 °C" for each failing point. */
export function findingLines(d: DeviationFull, tz: string): { point: string; since: string }[] {
  const out: { point: string; since: string }[] = [];
  for (const f of d.view?.failures ?? []) {
    const pi = paramFor(d, f.parameterKey);
    for (const w of f.failingPoints) {
      const at = w.point === null ? '' : ` at ${plainU(w.point, pi.pointUnit)}`;
      const err = w.error === null ? 'failed' : `read ${signedU(w.error, f.unit)}`;
      const start = w.start
        ? `from ${shortWhen(w.start, tz)}${w.startCheckCode ? `, the last ${w.startCheckCode} check that proved it` : w.startEvidenceKind === 'calibration' ? ', the last calibration that proved it' : ''}, to ${shortWhen(w.end, tz)} (${span(w.start, w.end)})`
        : `from the first recorded run to ${shortWhen(w.end, tz)}, as no earlier evidence proves it`;
      out.push({
        point: nb(`${f.label}${at} ${err}, outside ${plusMinusU(f.acceptanceLimit, f.unit)}`),
        since: nb(`Runs ${start}`),
      });
    }
  }
  return out;
}

export function headline(d: DeviationFull, tz: string): string {
  const f = d.view?.failures?.[0];
  const w = f?.failingPoints?.[0];
  if (!f || !w) return instrumentName(d);
  const pi = paramFor(d, f.parameterKey);
  const at = w.point === null ? '' : ` at ${plainU(w.point, pi.pointUnit)}`;
  const more = (d.view?.failures ?? []).reduce((n, x) => n + x.failingPoints.length, 0) - 1;
  void tz;
  return nb(`${f.label}${at} ${w.error === null ? 'failed' : signedU(w.error, f.unit)}${more > 0 ? ` and ${more} more` : ''}`);
}

export const when = (iso: string, tz: string) => dateTime(iso, tz);
export const dayOnly = (iso: string, tz: string) => date(iso, tz).replace(/ \d{4}$/, '');
export const timeOnly = (iso: string, tz: string) => clock(iso, tz);

/** Short date and time without the year when it is this year: "5 Dec, 11:30". */
export function shortWhen(iso: string, tz: string): string {
  const full = dateTime(iso, tz);
  const year = String(new Date().getFullYear());
  return full.replace(` ${year},`, ',');
}

/* ---------- artifacts ---------- */

export const SETTINGS_CODES = new Set(['confluence_not_connected', 'no_space_access', 'no_project_access', 'no_service_desk', 'request_type_fields', 'not_configured']);

export function artifactTitle(d: DeviationFull, a: Artifact): string {
  const inst = instrumentName(d);
  switch (a.kind) {
    case 'owner_issue': return personName(d, a.ownerId);
    case 'jsm_request': return `Repair and recalibration`;
    case 'confluence_report': return `Impact assessment`;
    case 'audit_page': return `Instrument history, ${inst}`;
    default: return 'Reminder';
  }
}

export function artifactStage(a: Artifact): string {
  switch (a.kind) {
    case 'owner_issue': return 'Creating the issue';
    case 'jsm_request': return 'Opening the request';
    case 'confluence_report': return 'Writing the page';
    case 'audit_page': return 'Updating the page';
    default: return 'Creating';
  }
}

export const isFinished = (a: Artifact) => a.status === 'created' || a.status === 'failed';
export const needsAdvance = (d: DeviationFull | null) =>
  !!d && d.status !== 'closed' && (d.status === 'opening' || (d.artifacts ?? []).some((a) => !isFinished(a)));

export type { AppErrorShape, Result };

export function matchesRun(d: DeviationFull, line: RunLine, query: string) {
  const {run, detail} = line;
  const words = [run.bookingId, run.ownerId, personName(d, run.ownerId), run.projectKey, projectName(d, run.projectKey),
    detail?.instrumentId, detail?.methodId, methodName(d, detail?.methodId), ...(detail?.samples ?? [])].join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => words.includes(word));
}

export function displayStatus(d: DeviationFull) {
  return d.status === 'closed' ? 'Closed' : needsAdvance(d) ? 'Opening' : 'Open';
}
