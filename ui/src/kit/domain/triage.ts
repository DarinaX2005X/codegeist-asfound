// View adapter over the product's engine. No triage rule lives here: verdicts, windows and
// reasons come from `assessImpact` in src/domain/impact.ts (alias `@domain`). This file only
// converts the kit's view records to the engine's input, and the engine's assessment back to
// what the object draws (brackets, dots, per-point rows, reason lines).
import {
  assessImpact, isGoodAt, ImpactInputError,
  type Booking as EBooking, type EvidenceEvent, type Instrument as EInstrument, type InstrumentParameter,
  type Method as EMethod, type Reason,
} from '@domain/impact';

export type Verdict = 'affected' | 'cleared' | 'outside';

export interface Parameter {
  key: string;
  label: string;          // "Column oven temperature at 40 °C" (the traced point)
  short: string;          // "column oven"
  unit: string;           // "°C"
  limit: number;          // instrument acceptance at calibration, ± in unit
  setPointUnit?: string;
  tracedPoint: number;    // the point the trace plots, e.g. 40
  points: number[];       // calibrated points, e.g. [25, 40, 60]
  decimals: number;
}

export interface Evidence {
  id: string;
  at: string;
  kind: 'calibration' | 'check';
  title: string;          // "Weekly oven check"
  checkCode?: string;     // "OVEN-WK", "SST"
  covers: number[];       // calibrated points this evidence proves; [] for SST
  error: number;          // error at the traced point
  pass: boolean;
  ref?: string;
}

/** As-found error per calibrated point, e.g. { 25: 0.2, 40: 1.4, 60: 0.4 } */
export type AsFound = Record<number, number>;

export interface Method {
  id: string;
  name: string;
  setPoint: number | null;   // null: the method does not use this parameter
  tolerance: number;
}

export interface Run {
  id: string;
  start: string;
  end: string;
  person: string;
  project: string;
  methodId: string;
  samples: string[];
  setPointUnknown?: boolean;
}

export type ReasonKind = 'over' | 'within' | 'wider' | 'unused' | 'unknown' | 'proven' | 'outside' | 'conservative';

export interface Triaged {
  run: Run;
  method: Method;
  verdict: Verdict;
  error: number | null;
  point: number | null;
  reasonKind: ReasonKind;
  reason: string;
}

export interface PointWindow {
  point: number;
  error: number;
  failed: boolean;
  from: Evidence;
  to: Evidence;
}

export function fmt(value: number, p: Pick<Parameter, 'unit' | 'decimals'>, signed = true): string {
  const v = Math.abs(value).toFixed(p.decimals);
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '±') : '';
  return `${sign}${v} ${p.unit}`;
}

// ---------- view → engine ----------

const LAB = 'sample';

function engineParam(p: Parameter): InstrumentParameter {
  return { key: p.key, label: p.label, unit: p.unit, points: p.points, acceptanceLimit: p.limit };
}

function engineEvidence(p: Parameter, instrumentId: string, e: Evidence): EvidenceEvent {
  return {
    id: e.id, labId: LAB, instrumentId, kind: e.kind, checkCode: e.checkCode, measuredAt: e.at,
    outcome: e.pass ? 'pass' : 'fail',
    covers: e.covers.length ? [{ parameterKey: p.key, points: e.covers }] : [],
    results: e.covers.includes(p.tracedPoint) ? [{ parameterKey: p.key, point: p.tracedPoint, asFoundError: e.error }] : [],
  };
}

function engineTrigger(p: Parameter, instrumentId: string, failing: Evidence, asFound: AsFound, asLeft: number): EvidenceEvent {
  return {
    ...engineEvidence(p, instrumentId, failing),
    outcome: Object.values(asFound).some((v) => Math.abs(v) > p.limit) ? 'fail' : 'pass',
    covers: [{ parameterKey: p.key, points: p.points }],
    results: p.points.map((pt) => ({ parameterKey: p.key, point: pt, asFoundError: asFound[pt], asLeftError: asLeft })),
  };
}

const engineMethod = (p: Parameter, m: Method): EMethod => ({
  id: m.id, labId: LAB, name: m.name,
  requirements: [{ parameterKey: p.key, instrumentIds: null, setPoint: m.setPoint, tolerance: m.setPoint === null ? 'not_used' : m.tolerance }],
});

const engineBooking = (p: Parameter, instrumentId: string, methods: Method[], r: Run): EBooking => ({
  id: r.id, labId: LAB, instrumentId, ownerId: r.person, projectKey: r.project, methodId: r.methodId, samples: r.samples,
  setPoints: { [p.key]: r.setPointUnknown ? null : methods.find((m) => m.id === r.methodId)?.setPoint ?? null },
  start: r.start, end: r.end, status: 'completed', source: 'sample',
});

// ---------- engine → view ----------

function reasonText(p: Parameter, r: Reason, asFound: AsFound): { kind: ReasonKind; text: string; error: number | null; point: number | null } {
  const tol = r.tolerance !== undefined ? `±${r.tolerance.toFixed(p.decimals)} ${p.unit}` : '';
  const used = r.pointsUsed ?? [];
  const e = r.error ?? null;
  // the point whose error the engine used: among the points used, the one that read that error
  const pt = used.find((u) => asFound[u] === e) ?? used[0] ?? null;
  const at = pt !== null ? `${pt} ${p.unit}` : '';
  switch (r.code) {
    case 'exceeds_tolerance':
      return r.setPoint === null
        ? { kind: 'unknown', error: e, point: pt, text: `Set point not recorded, so the worst point is used: ${fmt(e!, p)} against ${tol}` }
        : { kind: 'over', error: e, point: pt, text: `Set point ${at} read ${fmt(e!, p)}; the method allows ${tol}` };
    case 'within_tolerance':
      return r.pointFailed
        ? { kind: 'wider', error: e, point: pt, text: `The method allows ${tol}, wider than the ${fmt(e!, p)} error at ${at}` }
        : { kind: 'within', error: e, point: pt, text: `Set point ${at} read ${fmt(e!, p)}, within ${tol}` };
    case 'not_used_by_method':
      return { kind: 'unused', error: null, point: null, text: `Method does not use the ${p.short}` };
    case 'set_point_proven_good':
      return { kind: 'proven', error: e, point: pt, text: `The ${at} point was proven good after this run` };
    case 'no_method_recorded':
      return { kind: 'conservative', error: e, point: null, text: 'No method on record, so the run is treated as affected' };
    case 'no_requirement_on_record':
      return { kind: 'conservative', error: null, point: null, text: `The method says nothing about the ${p.short}, so the run is treated as affected` };
    default:
      return { kind: 'conservative', error: null, point: null, text: 'The failure was recorded without values, so the run is treated as affected' };
  }
}

/** Assess one instrument with the product engine and shape the result for the kit's object. */
export function triage(
  p: Parameter, evidence: Evidence[], failing: Evidence, asFound: AsFound, runs: Run[], methods: Method[],
  opts: { instrumentId?: string; assessedAt?: string; asLeft?: number } = {},
) {
  const id = opts.instrumentId ?? 'HPLC-3';
  const ep = engineParam(p);
  const instrument: EInstrument = { id, labId: LAB, name: id, parameters: [ep] };
  const trigger = engineTrigger(p, id, failing, asFound, opts.asLeft ?? 0.1);
  const prior = evidence.filter((e) => e.id !== failing.id);
  const priorEvents = prior.map((e) => engineEvidence(p, id, e));
  const evById = new Map(evidence.map((e) => [e.id, e]));

  let assessment: ReturnType<typeof assessImpact> | null = null;
  try {
    assessment = assessImpact({
      instrument, trigger, evidence: priorEvents,
      bookings: runs.map((r) => engineBooking(p, id, methods, r)),
      methods: methods.map((m) => engineMethod(p, m)),
      assessedAt: opts.assessedAt ?? failing.at,
    });
  } catch (err) {
    if (!(err instanceof ImpactInputError && err.code === 'trigger_not_failing')) throw err;
  }

  // per-point rows: a failing point takes the engine's window; a passing point shows where its proof stands
  const failure = assessment?.failures.find((f) => f.parameterKey === p.key);
  const newestFirst = [...priorEvents].sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  const windows: PointWindow[] = p.points.map((point) => {
    const fw = failure?.failingPoints.find((w) => w.point === point);
    const startId = fw ? fw.startEvidenceId : newestFirst.find((e) => Date.parse(e.measuredAt) < Date.parse(failing.at) && isGoodAt(e, ep, point))?.id;
    const from = (startId ? evById.get(startId) : undefined) ?? prior[0];
    return { point, error: asFound[point], failed: !!fw, from, to: failing };
  });

  const verdicts = new Map((assessment?.runs ?? []).map((v) => [v.bookingId, v]));
  const items: Triaged[] = runs.map((run) => {
    const method = methods.find((m) => m.id === run.methodId)!;
    const v = verdicts.get(run.id);
    if (!v) return { run, method, verdict: 'outside', error: null, point: null, reasonKind: 'outside', reason: 'Ran outside the suspect window' };
    const r = reasonText(p, v.reasons[0], asFound);
    return { run, method, verdict: v.verdict, error: r.error, point: r.point, reasonKind: r.kind, reason: r.text };
  });

  const traced = windows.find((w) => w.point === p.tracedPoint)!;
  return { windows, items, window: { from: traced.from, to: failing }, assessment };
}

export function groupBy<T>(list: T[], key: (t: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return [...map.entries()];
}
