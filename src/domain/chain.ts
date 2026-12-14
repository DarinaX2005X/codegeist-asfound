// Reference chain (02.1.4): a failed reference standard or a failed instrument used to calibrate others puts in question
// every check or calibration that used it inside its own suspect window. Each questioned instrument gets its own window
// and its runs go through the same engine (./impact). Pure, no I/O: runs in the function, in tests and in the browser.
//
// Rules (SAMPLE-LAB section 11, design rules marked [A] there):
// 1. Bound of the root: the largest |as-found error| among its failing points, in the parameter's unit.
// 2. A use is questioned when evidence of another item lists the reference in `usedReferenceIds` and was measured inside
//    the reference's window (inclusive). Its result is re-evaluated: |reading| + bound (converted to the checked
//    parameter's unit). It stays valid evidence when that is still inside the item's acceptance limit ("cleared by
//    margin"); otherwise it is rejected. A result without numbers cannot be re-evaluated and is rejected.
// 3. An item with rejected evidence: its window starts at its last valid good evidence before the first rejected record.
//    A later valid good as-found (evidence that does not rest on a questioned reference) closes the window: the item is
//    taken to have been in tolerance throughout (no step change assumed), its runs are examined and cleared, no lock.
//    Without such evidence the window stays open to the assessment, the item is locked and its runs are triaged with its
//    worst-case error L + bound (L = its own acceptance limit), which is also the bound it passes to the next level.
// 4. An item already in the chain is not assessed again (A calibrated B, B checked A): the level says so. The chain stops
//    at `maxDepth` and names the items it did not assess.
import { assessImpact, isGoodAt, type Booking, type EvidenceEvent, type ImpactAssessment, type Instrument, type InstrumentParameter, type Method, type Reason, type RunVerdict } from './impact';

export const CHAIN_VERSION = 'chain/1';
export const DEFAULT_CHAIN_DEPTH = 4;

/** Evidence as the chain needs it: which reference standards or instruments the check or calibration used. */
export type ChainEvidence = EvidenceEvent & { usedReferenceIds?: string[] };

export interface ChainInput {
  root: { instrument: Instrument; trigger: ChainEvidence; assessment: ImpactAssessment };
  instruments: Instrument[];
  /** Evidence of every instrument that may be in the chain (the root's included). */
  evidence: ChainEvidence[];
  /** Bookings of every instrument that may be in the chain. */
  bookings: Booking[];
  methods: Method[];
  assessedAt: string;
  maxDepth?: number;
}

export interface Bound {
  parameterKey: string;
  value: number | null;       // null = unknown (failure recorded without numbers)
  unit: string;
  /** Point of the parameter the bound was read at, in setPointUnit (for % conversions further down). */
  point: number | null;
  pointUnit: string;
}

export interface QuestionedResult {
  evidenceId: string;
  instrumentId: string;
  kind: 'calibration' | 'check';
  checkCode: string | null;
  measuredAt: string;
  referenceId: string;
  parameterKey: string;
  point: number | null;
  unit: string;
  reading: number | null;       // as-found of the record, signed
  addedBound: number | null;    // the reference's bound in this unit
  reevaluated: number | null;   // |reading| + addedBound
  limit: number;
  valid: boolean;
}

export type ChainLevelStatus =
  | 'root'                       // the failed item itself
  | 'window_open'                // rejected evidence, nothing later shows it good: locked, runs triaged
  | 'closed_by_later_evidence'   // rejected evidence, a later valid as-found inside tolerance: runs cleared, not locked
  | 'cleared_by_margin'          // every questioned record stays inside the limit with the bound added
  | 'already_in_chain'           // cycle: assessed at an earlier level
  | 'beyond_depth_limit';        // not assessed: the chain stops here

export interface ChainLevel {
  depth: number;
  instrumentId: string;
  instrumentName: string;
  questionedBy: string | null;   // reference one level up
  status: ChainLevelStatus;
  /** The worst case this item passes down (L + bound); null when it passes nothing down. */
  bound: Bound[];
  questioned: QuestionedResult[];
  window: { start: string | null; end: string } | null;
  startEvidenceId: string | null;
  closingEvidence: { id: string; measuredAt: string; checkCode: string | null } | null;
  /** Engine output for this item (root: the root assessment). Null for levels without a window. */
  assessment: ImpactAssessment | null;
  lock: boolean;
  /** One plain sentence a QA reviewer can paste. */
  note: string;
}

export interface ChainResult {
  version: typeof CHAIN_VERSION;
  levels: ChainLevel[];
  totals: { examined: number; affected: number; cleared: number; locked: string[] };
  truncated: boolean;
}

const EPS = 1e-9;
const ms = (iso: string) => Date.parse(iso);
const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= EPS);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---- Units: mass and gravimetric volume (water, 1 µL = 1 mg, ISO 8655-6) share one dimension; temperature differences.
const FACTORS: Record<string, { dim: string; f: number }> = {
  ug: { dim: 'm', f: 0.001 }, 'µg': { dim: 'm', f: 0.001 }, mg: { dim: 'm', f: 1 }, g: { dim: 'm', f: 1000 }, kg: { dim: 'm', f: 1e6 },
  nl: { dim: 'm', f: 0.001 }, ul: { dim: 'm', f: 1 }, 'µl': { dim: 'm', f: 1 }, ml: { dim: 'm', f: 1000 }, l: { dim: 'm', f: 1e6 },
  '°c': { dim: 't', f: 1 }, c: { dim: 't', f: 1 }, k: { dim: 't', f: 1 },
  nm: { dim: 'nm', f: 1 },
};
const factor = (u: string) => FACTORS[u.trim().toLowerCase().replace('μ', 'µ')];

/** Converts an absolute error `value` [fromUnit] into the unit of a checked parameter; % is relative to the checked point. */
export function convertBound(value: number, fromUnit: string, toUnit: string, toPoint: number | null, toPointUnit: string): number | null {
  if (fromUnit.trim().toLowerCase() === toUnit.trim().toLowerCase()) return value;
  const from = factor(fromUnit);
  if (!from) return null;
  if (toUnit.trim() === '%') {
    const pu = factor(toPointUnit);
    if (!pu || pu.dim !== from.dim || toPoint === null || toPoint === 0) return null;
    return (value * from.f) / (Math.abs(toPoint) * pu.f) * 100;
  }
  const to = factor(toUnit);
  if (!to || to.dim !== from.dim) return null;
  return (value * from.f) / to.f;
}

function bestBound(bounds: Bound[], p: InstrumentParameter, point: number | null): number | null {
  let best: number | null = null;
  for (const b of bounds) {
    if (b.value === null) return null; // unknown size of the reference's error: nothing can be re-evaluated
    const v = convertBound(b.value, b.unit, p.unit, point, p.setPointUnit ?? p.unit);
    if (v === null) continue;
    best = best === null ? v : Math.max(best, v);
  }
  return best;
}

function rootBounds(instrument: Instrument, a: ImpactAssessment): Bound[] {
  return a.failures.map((f) => {
    const p = instrument.parameters.find((x) => x.key === f.parameterKey)!;
    const worst = f.failingPoints.reduce<{ v: number | null; point: number | null }>((acc, w) => {
      if (w.error === null || acc.v === null) return { v: null, point: w.point };
      return Math.abs(w.error) > acc.v ? { v: Math.abs(w.error), point: w.point } : acc;
    }, { v: 0, point: null });
    return { parameterKey: f.parameterKey, value: worst.v, unit: f.unit, point: worst.point, pointUnit: p?.setPointUnit ?? f.unit };
  });
}

interface RefWindow { id: string; start: string | null; end: string; bounds: Bound[]; depth: number }

const affectedCodes = new Set(['exceeds_tolerance', 'no_requirement_on_record', 'no_method_recorded', 'failure_without_values']);

function resummarise(a: ImpactAssessment, runs: RunVerdict[]): ImpactAssessment {
  const uniq = (xs: string[]) => [...new Set(xs)].sort();
  const affected = runs.filter((r) => r.verdict === 'affected');
  const pairs = uniq(runs.map((r) => `${r.ownerId}\u0000${r.projectKey}`));
  return {
    ...a,
    runs,
    summary: { affected: affected.length, cleared: runs.length - affected.length, owners: uniq(affected.map((r) => r.ownerId)), projects: uniq(affected.map((r) => r.projectKey)), samples: uniq(affected.flatMap((r) => r.samples)) },
    byOwnerProject: pairs.map((k) => {
      const [ownerId, projectKey] = k.split('\u0000');
      const mine = runs.filter((r) => r.ownerId === ownerId && r.projectKey === projectKey);
      return { ownerId, projectKey, affected: mine.filter((r) => r.verdict === 'affected').map((r) => r.bookingId), cleared: mine.filter((r) => r.verdict === 'cleared').map((r) => r.bookingId) };
    }),
  };
}

/** Re-evaluates one record of `x` that used the reference `ref`. Returns one entry per covered parameter/point. */
function reevaluate(e: ChainEvidence, x: Instrument, ref: RefWindow): QuestionedResult[] {
  const out: QuestionedResult[] = [];
  for (const c of e.covers) {
    const p = x.parameters.find((q) => q.key === c.parameterKey);
    if (!p) continue;
    const points: (number | null)[] = c.points ?? (p.points.length ? p.points : [null]);
    for (const pt of points) {
      const r = e.results.find((q) => q.parameterKey === p.key && same(q.point, pt)) ?? e.results.find((q) => q.parameterKey === p.key && q.point === null);
      // A covered point without a result of its own: only the pass mark is known.
      if (!r && e.results.some((q) => q.parameterKey === p.key) && c.points === null && p.points.length) continue;
      const reading = r && typeof r.asFoundError === 'number' ? r.asFoundError : null;
      const added = bestBound(ref.bounds, p, pt);
      const reevaluated = reading === null || added === null ? null : r3(Math.abs(reading) + added);
      out.push({
        evidenceId: e.id, instrumentId: x.id, kind: e.kind, checkCode: e.checkCode ?? null, measuredAt: e.measuredAt, referenceId: ref.id,
        parameterKey: p.key, point: pt, unit: p.unit, reading, addedBound: added === null ? null : r3(added), reevaluated, limit: p.acceptanceLimit,
        valid: reevaluated !== null && reevaluated <= p.acceptanceLimit + EPS,
      });
    }
  }
  return out;
}

const inWindow = (t: string, start: string | null, end: string) => (start === null || ms(t) >= ms(start)) && ms(t) <= ms(end);

export function traceChain(input: ChainInput): ChainResult {
  const { root, instruments, evidence, bookings, methods, assessedAt } = input;
  const maxDepth = input.maxDepth ?? DEFAULT_CHAIN_DEPTH;
  const byId = new Map(instruments.map((i) => [i.id, i]));
  byId.set(root.instrument.id, root.instrument);
  const evidenceOf = (id: string) => evidence.filter((e) => e.instrumentId === id).sort((a, b) => ms(a.measuredAt) - ms(b.measuredAt) || (a.id < b.id ? -1 : 1));

  const rootLevel: ChainLevel = {
    depth: 0, instrumentId: root.instrument.id, instrumentName: root.instrument.name, questionedBy: null, status: 'root',
    bound: rootBounds(root.instrument, root.assessment), questioned: [],
    window: { start: root.assessment.windowStart, end: root.assessment.windowEnd }, startEvidenceId: null, closingEvidence: null,
    assessment: root.assessment, lock: true,
    note: `${root.instrument.name} failed; every check or calibration that used it inside its window is questioned.`,
  };
  const levels: ChainLevel[] = [rootLevel];
  const visited = new Set<string>([root.instrument.id]);
  // A record that rests on any item of the chain inside that item's window is not valid evidence for closing a window.
  const chainWindows: RefWindow[] = [{ id: root.instrument.id, start: root.assessment.windowStart, end: root.assessment.windowEnd, bounds: rootLevel.bound, depth: 0 }];
  let truncated = false;

  let frontier: RefWindow[] = [chainWindows[0]];
  while (frontier.length) {
    const next: RefWindow[] = [];
    for (const ref of frontier) {
      // Items whose evidence used this reference inside its window.
      const uses = evidence.filter((e) => e.instrumentId !== ref.id && (e.usedReferenceIds ?? []).includes(ref.id) && inWindow(e.measuredAt, ref.start, ref.end));
      const itemIds = [...new Set(uses.map((e) => e.instrumentId))].sort();
      for (const xid of itemIds) {
        const x = byId.get(xid);
        const depth = ref.depth + 1;
        const name = x?.name ?? xid;
        if (visited.has(xid)) {
          levels.push({ depth, instrumentId: xid, instrumentName: name, questionedBy: ref.id, status: 'already_in_chain', bound: [], questioned: [], window: null, startEvidenceId: null, closingEvidence: null, assessment: null, lock: false,
            note: `${name} was also checked with ${ref.id}, but it is already assessed at an earlier level of this chain, so it is not assessed twice.` });
          continue;
        }
        if (!x) continue; // a provider's reference outside the lab: nothing to assess
        if (depth > maxDepth) {
          truncated = true;
          levels.push({ depth, instrumentId: xid, instrumentName: name, questionedBy: ref.id, status: 'beyond_depth_limit', bound: [], questioned: [], window: null, startEvidenceId: null, closingEvidence: null, assessment: null, lock: false,
            note: `${name} was checked with ${ref.id} inside its window, but the chain stops at level ${maxDepth}; assess ${name} by hand.` });
          continue;
        }
        visited.add(xid);
        const level = assessItem(x, ref, depth, uses.filter((e) => e.instrumentId === xid));
        levels.push(level);
        if (level.status === 'window_open' && level.window) {
          const w: RefWindow = { id: xid, start: level.window.start, end: level.window.end, bounds: level.bound, depth };
          chainWindows.push(w);
          next.push(w);
        }
      }
    }
    frontier = next;
  }

  function restsOnChain(e: ChainEvidence): boolean {
    return (e.usedReferenceIds ?? []).some((rid) => chainWindows.some((w) => w.id === rid && inWindow(e.measuredAt, w.start, w.end)));
  }

  function assessItem(x: Instrument, ref: RefWindow, depth: number, used: ChainEvidence[]): ChainLevel {
    const questioned = used.flatMap((e) => reevaluate(e, x, ref));
    const rejected = questioned.filter((q) => !q.valid);
    const base = { depth, instrumentId: x.id, instrumentName: x.name, questionedBy: ref.id, questioned };
    if (rejected.length === 0) {
      return { ...base, status: 'cleared_by_margin', bound: [], window: null, startEvidenceId: null, closingEvidence: null, assessment: null, lock: false,
        note: `${x.name}: every record that used ${ref.id} stays inside its limit with ${ref.id}'s error added, so it remains valid evidence.` };
    }
    const rejectedIds = new Set(rejected.map((q) => q.evidenceId));
    const all = evidenceOf(x.id);
    const firstRejectedAt = rejected.reduce((a, q) => (ms(q.measuredAt) < ms(a) ? q.measuredAt : a), rejected[0].measuredAt);
    const lastRejectedAt = rejected.reduce((a, q) => (ms(q.measuredAt) > ms(a) ? q.measuredAt : a), rejected[0].measuredAt);

    // Worst case per rejected parameter/point: L + bound.
    const keys = [...new Map(rejected.map((q) => [`${q.parameterKey}\u0000${q.point}`, q])).values()];
    const results = keys.map((q) => {
      const p = x.parameters.find((y) => y.key === q.parameterKey)!;
      const added = bestBound(ref.bounds, p, q.point);
      return { parameterKey: p.key, point: q.point, asFoundError: added === null ? null : r3(p.acceptanceLimit + added), asLeftError: null };
    });
    const bound: Bound[] = [...new Set(keys.map((q) => q.parameterKey))].map((k) => {
      const p = x.parameters.find((y) => y.key === k)!;
      const mine = results.filter((r) => r.parameterKey === k);
      const unknown = mine.some((r) => r.asFoundError === null);
      const worst = mine.reduce<{ v: number; point: number | null }>((acc, r) => ((r.asFoundError ?? 0) > acc.v ? { v: r.asFoundError ?? 0, point: r.point } : acc), { v: 0, point: mine[0].point });
      return { parameterKey: k, value: unknown ? null : worst.v, unit: p.unit, point: worst.point, pointUnit: p.setPointUnit ?? p.unit };
    });

    // A later as-found inside the limit from evidence that does not rest on the chain closes the earlier period.
    const closing = keys.map((q) => {
      const p = x.parameters.find((y) => y.key === q.parameterKey)!;
      return all.find((e) => ms(e.measuredAt) > ms(lastRejectedAt) && !rejectedIds.has(e.id) && !restsOnChain(e) && isGoodAt(e, p, q.point)) ?? null;
    });
    const closedAll = closing.every((c) => c !== null);
    const closingEvidence = closedAll
      ? closing.reduce((a, c) => (ms(c!.measuredAt) > ms(a!.measuredAt) ? c : a))!
      : null;

    const trigger: EvidenceEvent = {
      id: `chain:${x.id}:${ref.id}`, labId: x.labId, instrumentId: x.id, kind: 'check', measuredAt: firstRejectedAt, outcome: 'fail',
      covers: keys.map((q) => ({ parameterKey: q.parameterKey, points: q.point === null ? null : [q.point] })),
      results,
    };
    const priorValid = all.filter((e) => ms(e.measuredAt) < ms(firstRejectedAt) && !rejectedIds.has(e.id));
    const end = closingEvidence ? closingEvidence.measuredAt : assessedAt;
    let a = assessImpact({ instrument: x, trigger, evidence: priorValid, bookings: bookings.filter((b) => b.instrumentId === x.id), methods, assessedAt: end });
    const start = a.windowStart;
    const reading = (q: QuestionedResult) => (q.reading === null ? 'no value' : `${q.reading > 0 ? '+' : q.reading < 0 ? '−' : ''}${Math.abs(q.reading)} ${q.unit}`);
    const worstRejected = rejected.reduce((a2, q) => ((q.reevaluated ?? Infinity) > (a2.reevaluated ?? Infinity) ? q : a2));

    if (closingEvidence) {
      const runs = a.runs.map((r): RunVerdict => ({
        ...r, verdict: 'cleared',
        reasons: r.reasons.map((rs): Reason => ({ code: 'set_point_proven_good', parameterKey: rs.parameterKey, unit: rs.unit, setPoint: rs.setPoint ?? null })),
      }));
      a = resummarise({ ...a, upcomingBookingIds: [] }, runs);
      const when = closingEvidence.measuredAt.slice(0, 10);
      return { ...base, status: 'closed_by_later_evidence', bound: [], window: { start, end }, startEvidenceId: a.failures[0]?.failingPoints[0]?.startEvidenceId ?? null,
        closingEvidence: { id: closingEvidence.id, measuredAt: closingEvidence.measuredAt, checkCode: closingEvidence.checkCode ?? null }, assessment: a, lock: false,
        note: `${x.name}: the ${worstRejected.checkCode ?? worstRejected.kind} of ${worstRejected.measuredAt.slice(0, 10)} read ${reading(worstRejected)}; with ${ref.id}'s error added it is ${worstRejected.reevaluated ?? 'unknown'} ${worstRejected.unit}, outside ±${worstRejected.limit} ${worstRejected.unit}. A later independent as-found on ${when} is inside tolerance, so the runs before it are cleared (no step change assumed).` };
    }
    const b0 = bound[0];
    return { ...base, status: 'window_open', bound, window: { start, end }, startEvidenceId: a.failures[0]?.failingPoints[0]?.startEvidenceId ?? null, closingEvidence: null, assessment: a, lock: true,
      note: `${x.name}: the ${worstRejected.checkCode ?? worstRejected.kind} of ${worstRejected.measuredAt.slice(0, 10)} read ${reading(worstRejected)}; with ${ref.id}'s error added it is ${worstRejected.reevaluated ?? 'unknown'} ${worstRejected.unit}, outside ±${worstRejected.limit} ${worstRejected.unit}. Nothing later shows it good, so its runs are triaged with a worst-case error of ${b0?.value ?? 'unknown'} ${b0?.unit ?? ''}.`.trim() };
  }

  const runsAll = levels.flatMap((l) => l.assessment?.runs ?? []);
  const seen = new Set<string>();
  const unique = runsAll.filter((r) => (seen.has(r.bookingId) ? false : (seen.add(r.bookingId), true)));
  const affected = unique.filter((r) => r.verdict === 'affected').length;
  return {
    version: CHAIN_VERSION,
    levels,
    totals: { examined: unique.length, affected, cleared: unique.length - affected, locked: levels.filter((l) => l.lock).map((l) => l.instrumentId) },
    truncated,
  };
}

/** Every run the chain examined, each once, root first. */
export function chainRuns(chain: ChainResult): RunVerdict[] {
  const seen = new Set<string>();
  return chain.levels.flatMap((l) => l.assessment?.runs ?? []).filter((r) => (seen.has(r.bookingId) ? false : (seen.add(r.bookingId), true)));
}

/** True when an assessment's root questions anything (worth showing levels). */
export const hasChain = (c: ChainResult | null | undefined): c is ChainResult => !!c && c.levels.length > 1;

export { affectedCodes as CHAIN_AFFECTED_CODES };
