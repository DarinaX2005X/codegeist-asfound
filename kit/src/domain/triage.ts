// Kit-side triage, written to the rules in SAMPLE-LAB.md section 5 and PROJECT.md, so every
// scene shows real verdicts. Pure: no React, no DOM. The product's engine belongs to the
// tech lead's contracts; this file only feeds the kit's object.
//
// Each calibrated point has its own window: from the last passing evidence that covers that
// point to the as-found measurement. A point opens a window when its as-found error is
// outside the instrument limit. A run is judged at the point its method uses.

export type Verdict = 'affected' | 'cleared' | 'outside';

export interface Parameter {
  key: string;
  label: string;          // "Column oven temperature at 40 °C" (the traced point)
  short: string;          // "column oven"
  unit: string;           // "°C"
  limit: number;          // instrument acceptance at calibration, ± in unit
  tracedPoint: number;    // the point the trace plots, e.g. 40
  points: number[];       // calibrated points, e.g. [25, 40, 60]
  decimals: number;
}

export interface Evidence {
  id: string;
  at: string;             // ISO in the lab's time zone
  kind: 'calibration' | 'check';
  title: string;          // "Weekly oven check"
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
  tolerance: number;         // ± allowed by the method's robustness study
}

export interface Run {
  id: string;
  start: string;
  end: string;
  person: string;
  project: string;           // Jira project key
  methodId: string;
  samples: string[];
  setPointUnknown?: boolean; // imported from CSV without a set point
}

export type ReasonKind = 'over' | 'within' | 'wider' | 'unused' | 'unknown' | 'proven' | 'outside';

export interface Triaged {
  run: Run;
  method: Method;
  verdict: Verdict;
  error: number | null;      // the error that applies to this run
  point: number | null;      // the calibrated point that judged it
  reasonKind: ReasonKind;
  reason: string;
}

export interface PointWindow {
  point: number;
  error: number;
  failed: boolean;           // outside the instrument limit: the window is open
  from: Evidence;            // last passing evidence covering this point
  to: Evidence;
}

export function fmt(value: number, p: Pick<Parameter, 'unit' | 'decimals'>, signed = true): string {
  const v = Math.abs(value).toFixed(p.decimals);
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '±') : '';
  return `${sign}${v} ${p.unit}`;
}

const ms = (iso: string) => Date.parse(iso);
const dayLabel = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Last passing evidence covering a point, before the as-found measurement. */
export function lastGoodFor(evidence: Evidence[], failing: Evidence, point: number): Evidence | undefined {
  return evidence
    .filter((e) => e.pass && e.covers.includes(point) && ms(e.at) < ms(failing.at))
    .sort((a, b) => ms(b.at) - ms(a.at))[0];
}

export function pointWindows(p: Parameter, evidence: Evidence[], failing: Evidence, asFound: AsFound): PointWindow[] {
  return p.points.map((point) => {
    const from = lastGoodFor(evidence, failing, point);
    if (!from) throw new Error(`No passing evidence covers ${point} ${p.unit}`);
    const error = asFound[point];
    return { point, error, failed: Math.abs(error) > p.limit, from, to: failing };
  });
}

/** The calibrated points that judge a set point: itself, or both neighbours. */
function pointsFor(p: Parameter, setPoint: number): number[] {
  if (p.points.includes(setPoint)) return [setPoint];
  const lower = [...p.points].reverse().find((x) => x < setPoint);
  const upper = p.points.find((x) => x > setPoint);
  return [lower, upper].filter((x): x is number => x !== undefined);
}

export function triage(p: Parameter, evidence: Evidence[], failing: Evidence, asFound: AsFound, runs: Run[], methods: Method[]) {
  const windows = pointWindows(p, evidence, failing, asFound);
  const open = windows.filter((w) => w.failed);
  const end = ms(failing.at);
  // runs are listed from the earliest open window; with nothing open, from the traced point's window
  const listFrom = Math.min(...(open.length ? open : windows.filter((w) => w.point === p.tracedPoint)).map((w) => ms(w.from.at)));
  const win = (pt: number) => windows.find((w) => w.point === pt)!;
  const tol = (m: Method) => `±${m.tolerance.toFixed(p.decimals)} ${p.unit}`;

  const items: Triaged[] = runs.map((run) => {
    const method = methods.find((m) => m.id === run.methodId)!;
    const base = { run, method };
    if (!(ms(run.end) >= listFrom && ms(run.start) <= end)) {
      return { ...base, verdict: 'outside', error: null, point: null, reasonKind: 'outside', reason: 'Ran outside the suspect window' };
    }
    if (method.setPoint === null) {
      return { ...base, verdict: 'cleared', error: null, point: null, reasonKind: 'unused', reason: `Method does not use the ${p.short}` };
    }
    const candidates = run.setPointUnknown ? p.points : pointsFor(p, method.setPoint);
    // the worst candidate decides; an unknown set point is judged at the worst point of all
    const w = candidates.map(win).sort((a, b) => Math.abs(b.error) - Math.abs(a.error))[0];
    const sp = `${w.point} ${p.unit}`;
    const e = w.error;
    if (ms(run.end) < ms(w.from.at)) {
      return {
        ...base, verdict: 'cleared', error: e, point: w.point, reasonKind: 'proven',
        reason: `The ${sp} point was proven good after this run by the ${w.from.title.toLowerCase()} on ${dayLabel(w.from.at)}`,
      };
    }
    if (Math.abs(e) > method.tolerance) {
      return {
        ...base, verdict: 'affected', error: e, point: w.point, reasonKind: run.setPointUnknown ? 'unknown' : 'over',
        reason: run.setPointUnknown
          ? `Set point not recorded, so the worst point is used: ${fmt(e, p)} at ${sp} against ${tol(method)}`
          : `Set point ${sp} read ${fmt(e, p)}; the method allows ${tol(method)}`,
      };
    }
    return w.failed
      ? { ...base, verdict: 'cleared', error: e, point: w.point, reasonKind: 'wider', reason: `The method allows ${tol(method)}, wider than the ${fmt(e, p)} error at ${sp}` }
      : { ...base, verdict: 'cleared', error: e, point: w.point, reasonKind: 'within', reason: `Set point ${sp} read ${fmt(e, p)}, within ${tol(method)}` };
  });
  const traced = win(p.tracedPoint);
  return { windows, items, window: { from: traced.from, to: failing } };
}

export function groupBy<T>(list: T[], key: (t: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return [...map.entries()];
}
