// Benchtrace impact engine: the one implementation of the triage rules (the kit's triage.ts must not diverge from it).
// Pure and isomorphic: no Node or browser imports, so the same code runs in Forge functions,
// in the Custom UI (live what-if while the as-found value is typed) and in local tests.
//
// Rules (PROJECT.md, SAMPLE-LAB.md section 5):
// 1. A parameter fails when the as-found error at any calibrated point exceeds the instrument's acceptance limit.
// 2. The window of a failing point starts at the last evidence that covers that parameter AT that point and shows it
//    good (as found, or as left after adjustment, within the acceptance limit). Evidence that does not cover it never
//    starts the window (per-run SST does not prove oven temperature). No such evidence: the window is open-ended back.
// 3. The window ends at the moment the failing value was measured when the instrument was adjusted back within limits
//    on that visit; when it was not (a failed check), it ends at the assessment (the moment the instrument is locked).
//    Both edges inclusive.
// 4. A run is listed when it overlaps the window of its parameter; cancelled and no-show bookings are left out.
// 5. Per run and parameter, the error is read at the run's set point: exact point, the larger of the two neighbours
//    between points, the nearest point outside the range, the largest of all points when the set point is unknown.
//    Affected when |error| > method tolerance; otherwise cleared with the reason.

export const ENGINE_VERSION = 'impact/2';

export type ParameterKey = string;

export interface InstrumentParameter {
  key: ParameterKey;          // 'column_oven_temp'
  label: string;              // 'Column oven temperature'
  unit: string;               // unit of the error and of tolerances: '°C', '%', 'mg', 'nm'
  setPointUnit?: string;      // unit of the calibrated points if different: 'mL/min', 'uL', 'g'
  points: number[];           // calibrated set points, ascending; [] when the parameter has a single unnamed point
  acceptanceLimit: number;    // calibration passes when |error| <= this at every point
}

export interface Instrument {
  id: string;                 // 'HPLC-3'
  labId: string;
  name: string;
  parameters: InstrumentParameter[];
}

/** What a method needs from one parameter. tolerance 'not_used' = the method does not use it (oven off). */
export interface MethodRequirement {
  parameterKey: ParameterKey;
  instrumentIds: string[] | null; // null = any instrument that has the parameter
  setPoint: number | null;        // default set point copied into new bookings
  tolerance: number | 'not_used'; // ± in the parameter's unit
}

export interface Method {
  id: string;                 // 'M-RPA-117'
  labId: string;
  name: string;
  requirements: MethodRequirement[];
}

export type BookingStatus = 'booked' | 'completed' | 'cancelled' | 'no_show';

export interface Booking {
  id: string;
  labId: string;
  instrumentId: string;
  ownerId: string;            // Person.id
  projectKey: string;         // 'STAB'
  methodId: string | null;
  samples: string[];
  setPoints: Record<ParameterKey, number | null>; // recorded at booking (prefilled from the method); missing or null = unknown
  start: string;              // ISO 8601 with offset
  end: string;
  status: BookingStatus;
  source: 'calendar' | 'csv' | 'rovo' | 'sample';
}

export interface PointResult {
  parameterKey: ParameterKey;
  point: number | null;       // calibrated point; null for a parameter without points
  asFoundError: number | null;
  asLeftError?: number | null;
}

export interface Coverage {
  parameterKey: ParameterKey;
  points: number[] | null;    // null = every point of the parameter
}

/** A calibration or an intermediate check. */
export interface EvidenceEvent {
  id: string;
  labId: string;
  instrumentId: string;
  kind: 'calibration' | 'check';
  checkCode?: string;         // 'OVEN-WK', 'SST', 'BAL-DAILY'
  measuredAt: string;         // when the as-found values were taken (not when the certificate arrived)
  outcome: 'pass' | 'fail';
  covers: Coverage[];
  results: PointResult[];     // may be empty for a pass/fail-only check
}

export type ReasonCode =
  | 'exceeds_tolerance'        // affected
  | 'within_tolerance'         // cleared (pointFailed tells "tolerance wider than the error" from "set point reads fine")
  | 'not_used_by_method'       // cleared
  | 'set_point_proven_good'    // cleared: the point the run used was shown good after the run
  | 'no_requirement_on_record' // affected: method says nothing about this parameter (conservative)
  | 'no_method_recorded'       // affected (conservative)
  | 'failure_without_values';  // affected: failure recorded without numbers

export interface Reason {
  code: ReasonCode;
  parameterKey: ParameterKey;
  unit: string;
  setPoint?: number | null;    // the run's set point; null = unknown
  pointsUsed?: number[];       // calibrated points the error was read from
  error?: number;              // signed error used
  pointFailed?: boolean;       // the point(s) used are outside the acceptance limit
  tolerance?: number;
}

export type Verdict = 'affected' | 'cleared';

export interface RunVerdict {
  bookingId: string;
  ownerId: string;
  projectKey: string;
  methodId: string | null;
  samples: string[];
  start: string;
  end: string;
  verdict: Verdict;
  reasons: Reason[];          // one per failing parameter whose window the run overlaps
}

export interface PointWindow {
  point: number | null;
  error: number | null;
  start: string | null;       // null = no good evidence on record
  startEvidenceId: string | null;
  startEvidenceKind: 'calibration' | 'check' | null;
  startCheckCode: string | null;
  end: string;
}

export interface ParameterFailure {
  parameterKey: ParameterKey;
  label: string;
  unit: string;
  acceptanceLimit: number;
  failingPoints: PointWindow[];
  windowStart: string | null; // earliest start among failing points
  windowEnd: string;
  adjusted: boolean;          // as-left within limits at every failing point
  ignoredEvidence: { id: string; checkCode: string | null; measuredAt: string }[]; // passed but did not cover: shown in the report
}

export interface ImpactInput {
  instrument: Instrument;
  trigger: EvidenceEvent;
  evidence: EvidenceEvent[];   // this instrument's events; may include the trigger
  bookings: Booking[];         // this instrument's bookings from the earliest possible start; future ones too
  methods: Method[];
  assessedAt: string;
}

export interface ImpactAssessment {
  engineVersion: string;
  instrumentId: string;
  triggerEventId: string;
  assessedAt: string;
  inputHash: string;
  failures: ParameterFailure[];
  windowStart: string | null;
  windowEnd: string;
  runs: RunVerdict[];          // ordered by start, then id
  upcomingBookingIds: string[];// booked after assessedAt: displaced by the lock
  summary: { affected: number; cleared: number; owners: string[]; projects: string[]; samples: string[] };
  byOwnerProject: { ownerId: string; projectKey: string; affected: string[]; cleared: string[] }[];
}

export type ImpactInputErrorCode = 'trigger_not_failing' | 'unknown_parameter' | 'wrong_instrument' | 'invalid_time';

export class ImpactInputError extends Error {
  code: ImpactInputErrorCode;
  constructor(code: ImpactInputErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const EPS = 1e-9;
const ms = (iso: string) => {
  const v = Date.parse(iso);
  if (Number.isNaN(v)) throw new ImpactInputError('invalid_time', `Not a valid time: ${iso}`);
  return v;
};
const within = (e: number | null | undefined, limit: number) => typeof e === 'number' && Math.abs(e) <= limit + EPS;
const samePoint = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= EPS);

function coversPoint(e: EvidenceEvent, p: InstrumentParameter, point: number | null): boolean {
  const c = e.covers.find((x) => x.parameterKey === p.key);
  if (!c) return false;
  if (c.points === null || point === null) return true;
  return c.points.some((x) => samePoint(x, point));
}

/** Did event e show parameter p good at `point`? */
export function isGoodAt(e: EvidenceEvent, p: InstrumentParameter, point: number | null): boolean {
  if (!coversPoint(e, p, point)) return false;
  const r = e.results.find((x) => x.parameterKey === p.key && samePoint(x.point, point))
    ?? (point === null ? undefined : e.results.find((x) => x.parameterKey === p.key && x.point === null));
  if (r) {
    if (within(r.asLeftError, p.acceptanceLimit)) return true;
    if (typeof r.asFoundError === 'number') return within(r.asFoundError, p.acceptanceLimit);
  }
  return e.outcome === 'pass';
}

/** Failing points of the trigger. A failure recorded without numbers fails every covered point. */
export function failingPoints(instrument: Instrument, trigger: EvidenceEvent): Map<ParameterKey, { point: number | null; error: number | null }[]> {
  const byKey = new Map(instrument.parameters.map((p) => [p.key, p]));
  const out = new Map<ParameterKey, { point: number | null; error: number | null }[]>();
  const add = (k: ParameterKey, v: { point: number | null; error: number | null }) => out.set(k, [...(out.get(k) ?? []), v]);
  for (const r of trigger.results) {
    const p = byKey.get(r.parameterKey);
    if (!p) throw new ImpactInputError('unknown_parameter', `${r.parameterKey} is not a calibrated parameter of ${instrument.name}`);
    if (typeof r.asFoundError === 'number' && !within(r.asFoundError, p.acceptanceLimit)) add(p.key, { point: r.point, error: r.asFoundError });
  }
  if (out.size === 0 && trigger.outcome === 'fail') {
    for (const c of trigger.covers) {
      const p = byKey.get(c.parameterKey);
      if (!p) throw new ImpactInputError('unknown_parameter', `${c.parameterKey} is not a calibrated parameter of ${instrument.name}`);
      // Numbers entered for this parameter and all inside the limit: they decide, the "fail" mark does not.
      if (trigger.results.some((x) => x.parameterKey === p.key && typeof x.asFoundError === 'number')) continue;
      const pts = c.points ?? (p.points.length ? p.points : [null]);
      for (const pt of pts) {
        const r = trigger.results.find((x) => x.parameterKey === p.key && samePoint(x.point, pt));
        if (!r || !within(r.asFoundError, p.acceptanceLimit)) add(p.key, { point: pt, error: null });
      }
    }
  }
  return out;
}

/** Points whose as-found error applies to a run at `setPoint` (rule 5). */
export function pointsForSetPoint(points: number[], setPoint: number | null | undefined): number[] {
  if (points.length === 0) return [];
  if (setPoint === null || setPoint === undefined) return [...points];
  const exact = points.find((x) => samePoint(x, setPoint));
  if (exact !== undefined) return [exact];
  if (setPoint < points[0]) return [points[0]];
  if (setPoint > points[points.length - 1]) return [points[points.length - 1]];
  for (let i = 0; i < points.length - 1; i++) if (setPoint > points[i] && setPoint < points[i + 1]) return [points[i], points[i + 1]];
  return [...points];
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

export function assessImpact(input: ImpactInput): ImpactAssessment {
  const { instrument, trigger, evidence, bookings, methods, assessedAt } = input;
  if (trigger.instrumentId !== instrument.id) throw new ImpactInputError('wrong_instrument', 'The result belongs to another instrument.');
  const failing = failingPoints(instrument, trigger);
  if (failing.size === 0) {
    throw new ImpactInputError('trigger_not_failing', 'Every value is inside its acceptance limit, so no run is under suspicion. Save it as a passing result.');
  }
  const triggerAt = ms(trigger.measuredAt);
  const nowMs = ms(assessedAt);
  const prior = evidence
    .filter((e) => e.instrumentId === instrument.id && e.id !== trigger.id && ms(e.measuredAt) < triggerAt)
    .sort((a, b) => ms(b.measuredAt) - ms(a.measuredAt) || (a.id < b.id ? 1 : -1));
  const paramByKey = new Map(instrument.parameters.map((p) => [p.key, p]));

  const failures: ParameterFailure[] = [...failing.entries()].map(([key, pts]) => {
    const p = paramByKey.get(key)!;
    const adjusted = pts.every((fp) => within(trigger.results.find((r) => r.parameterKey === key && samePoint(r.point, fp.point))?.asLeftError, p.acceptanceLimit));
    const end = adjusted ? trigger.measuredAt : assessedAt;
    const failingPointsOut: PointWindow[] = pts.map((fp) => {
      const good = prior.find((e) => isGoodAt(e, p, fp.point)) ?? null;
      return {
        point: fp.point, error: fp.error,
        start: good ? good.measuredAt : null,
        startEvidenceId: good ? good.id : null,
        startEvidenceKind: good ? good.kind : null,
        startCheckCode: good?.checkCode ?? null,
        end,
      };
    });
    const starts = failingPointsOut.map((w) => w.start);
    const windowStart = starts.includes(null) ? null : starts.reduce((a, b) => (ms(a!) <= ms(b!) ? a : b));
    const ignoredEvidence = prior
      .filter((e) => e.outcome === 'pass' && (windowStart === null || ms(e.measuredAt) > ms(windowStart)) && !e.covers.some((c) => c.parameterKey === key))
      .map((e) => ({ id: e.id, checkCode: e.checkCode ?? null, measuredAt: e.measuredAt }));
    return { parameterKey: key, label: p.label, unit: p.unit, acceptanceLimit: p.acceptanceLimit, failingPoints: failingPointsOut, windowStart, windowEnd: end, adjusted, ignoredEvidence };
  });

  const overlaps = (bs: number, be: number, start: string | null, end: string) => (start === null || be >= ms(start)) && bs <= ms(end);
  const methodById = new Map(methods.map((m) => [m.id, m]));
  const ordered = bookings.filter((b) => b.instrumentId === instrument.id).sort((a, b) => ms(a.start) - ms(b.start) || (a.id < b.id ? -1 : 1));
  const runs: RunVerdict[] = [];
  const upcoming: string[] = [];

  for (const b of ordered) {
    if (b.status === 'cancelled' || b.status === 'no_show') continue; // rule 4: not a run
    const bs = ms(b.start);
    const be = ms(b.end);
    if (bs > nowMs) { if (b.status === 'booked') upcoming.push(b.id); continue; }
    const hits = failures.filter((f) => overlaps(bs, be, f.windowStart, f.windowEnd));
    if (hits.length === 0) continue;
    const method = b.methodId ? methodById.get(b.methodId) : undefined;

    const reasons: Reason[] = hits.map((f): Reason => {
      const p = paramByKey.get(f.parameterKey)!;
      const base = { parameterKey: f.parameterKey, unit: f.unit };
      if (f.failingPoints.some((w) => w.error === null)) return { code: 'failure_without_values', ...base };
      if (!method) return { code: 'no_method_recorded', ...base, error: Math.max(...f.failingPoints.map((w) => w.error!)) };
      const req = method.requirements.find((r) => r.parameterKey === f.parameterKey && (r.instrumentIds === null || r.instrumentIds.includes(instrument.id)));
      if (!req) return { code: 'no_requirement_on_record', ...base };
      const setPoint = b.setPoints[f.parameterKey] ?? null;
      if (req.tolerance === 'not_used') return { code: 'not_used_by_method', ...base, setPoint };
      const used = pointsForSetPoint(p.points, setPoint);
      // Signed error with the largest magnitude among the points used (or the single unnamed point).
      const resultsUsed = used.length
        ? used.map((pt) => trigger.results.find((r) => r.parameterKey === p.key && samePoint(r.point, pt)))
        : trigger.results.filter((r) => r.parameterKey === p.key);
      const errors = resultsUsed.map((r) => r?.asFoundError).filter((e): e is number => typeof e === 'number');
      const failingUsed = f.failingPoints.filter((w) => used.length === 0 || used.some((u) => samePoint(u, w.point)));
      if (errors.length === 0) {
        // The run's point was not measured on this visit: fall back to the worst failing error (conservative).
        const worst = f.failingPoints.reduce((a, w) => (Math.abs(w.error!) > Math.abs(a) ? w.error! : a), 0);
        return Math.abs(worst) > req.tolerance + EPS
          ? { code: 'exceeds_tolerance', ...base, setPoint, pointsUsed: used, error: worst, pointFailed: true, tolerance: req.tolerance }
          : { code: 'within_tolerance', ...base, setPoint, pointsUsed: used, error: worst, pointFailed: true, tolerance: req.tolerance };
      }
      const error = errors.reduce((a, e) => (Math.abs(e) > Math.abs(a) ? e : a), 0);
      const pointFailed = failingUsed.length > 0;
      // The point the run used failed, but evidence after the run showed that point good: not in its window.
      if (pointFailed && !failingUsed.some((w) => overlaps(bs, be, w.start, w.end))) {
        return { code: 'set_point_proven_good', ...base, setPoint, pointsUsed: used, error, pointFailed, tolerance: req.tolerance };
      }
      return Math.abs(error) > req.tolerance + EPS
        ? { code: 'exceeds_tolerance', ...base, setPoint, pointsUsed: used, error, pointFailed, tolerance: req.tolerance }
        : { code: 'within_tolerance', ...base, setPoint, pointsUsed: used, error, pointFailed, tolerance: req.tolerance };
    });
    const affectedCodes: ReasonCode[] = ['exceeds_tolerance', 'no_requirement_on_record', 'no_method_recorded', 'failure_without_values'];
    runs.push({
      bookingId: b.id, ownerId: b.ownerId, projectKey: b.projectKey, methodId: b.methodId, samples: b.samples, start: b.start, end: b.end,
      verdict: reasons.some((r) => affectedCodes.includes(r.code)) ? 'affected' : 'cleared',
      reasons,
    });
  }

  const affected = runs.filter((r) => r.verdict === 'affected');
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  const pairs = uniq(runs.map((r) => `${r.ownerId}\u0000${r.projectKey}`));
  const byOwnerProject = pairs.map((k) => {
    const [ownerId, projectKey] = k.split('\u0000');
    const mine = runs.filter((r) => r.ownerId === ownerId && r.projectKey === projectKey);
    return { ownerId, projectKey, affected: mine.filter((r) => r.verdict === 'affected').map((r) => r.bookingId), cleared: mine.filter((r) => r.verdict === 'cleared').map((r) => r.bookingId) };
  });
  const starts = failures.map((f) => f.windowStart);
  const windowStart = starts.includes(null) ? null : starts.reduce((a, b) => (ms(a!) <= ms(b!) ? a : b));
  const windowEnd = failures.map((f) => f.windowEnd).reduce((a, b) => (ms(a) >= ms(b) ? a : b));

  const usedMethodIds = new Set(ordered.map((b) => b.methodId).filter((x): x is string => !!x));
  const inputHash = fnv1a(canonical({
    v: ENGINE_VERSION,
    params: instrument.parameters,
    trigger: { measuredAt: trigger.measuredAt, outcome: trigger.outcome, covers: trigger.covers, results: trigger.results },
    evidence: prior.map((e) => ({ id: e.id, measuredAt: e.measuredAt, outcome: e.outcome, covers: e.covers, results: e.results })),
    bookings: ordered.map((b) => ({ id: b.id, start: b.start, end: b.end, status: b.status, methodId: b.methodId, ownerId: b.ownerId, projectKey: b.projectKey, samples: b.samples, setPoints: b.setPoints })),
    methods: methods.filter((m) => usedMethodIds.has(m.id)).map((m) => ({ id: m.id, r: m.requirements })),
    open: failures.some((f) => !f.adjusted) ? assessedAt : null,
  }));

  return {
    engineVersion: ENGINE_VERSION,
    instrumentId: instrument.id,
    triggerEventId: trigger.id,
    assessedAt,
    inputHash,
    failures,
    windowStart,
    windowEnd,
    runs,
    upcomingBookingIds: upcoming,
    summary: {
      affected: affected.length,
      cleared: runs.length - affected.length,
      owners: uniq(affected.map((r) => r.ownerId)),
      projects: uniq(affected.map((r) => r.projectKey)),
      samples: uniq(affected.flatMap((r) => r.samples)),
    },
    byOwnerProject,
  };
}
