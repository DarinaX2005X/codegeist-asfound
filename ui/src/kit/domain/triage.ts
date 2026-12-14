// Kit-side triage, written to the rules in SAMPLE-LAB.md section 5 so every scene shows real
// verdicts. Pure: no React, no DOM. The product's engine belongs to the tech lead's contracts;
// this file only feeds the kit's object.

export type Verdict = 'affected' | 'cleared' | 'outside';

export interface Parameter {
  key: string;
  label: string;          // "Column oven temperature"
  short: string;          // "column oven"
  unit: string;           // "°C"
  limit: number;          // instrument acceptance at calibration, ± in unit
  tracedPoint: number;    // the point the trace plots (the weekly check point), e.g. 40
  decimals: number;
}

export interface Evidence {
  id: string;
  at: string;             // ISO in the lab's time zone
  kind: 'calibration' | 'check';
  title: string;          // "Weekly oven check"
  covers: boolean;        // does it cover the failed parameter? SST does not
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

export type ReasonKind = 'over' | 'within' | 'wider' | 'unused' | 'unknown' | 'outside';

export interface Triaged {
  run: Run;
  method: Method;
  verdict: Verdict;
  error: number | null;      // the error that applies to this run
  reasonKind: ReasonKind;
  reason: string;
}

export function fmt(value: number, p: Pick<Parameter, 'unit' | 'decimals'>, signed = true): string {
  const v = Math.abs(value).toFixed(p.decimals);
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '±') : '';
  return `${sign}${v} ${p.unit}`;
}

const ms = (iso: string) => Date.parse(iso);

/** Last passing evidence that covers the failed parameter, before the as-found measurement. */
export function lastGoodBefore(evidence: Evidence[], failing: Evidence): Evidence | undefined {
  return evidence
    .filter((e) => e.pass && e.covers && ms(e.at) < ms(failing.at))
    .sort((a, b) => ms(b.at) - ms(a.at))[0];
}

/** Error that applies at a set point: the nearest calibrated point, the larger neighbour when between. */
export function errorAt(asFound: AsFound, setPoint: number): number {
  const pts = Object.keys(asFound).map(Number).sort((a, b) => a - b);
  if (pts.includes(setPoint)) return asFound[setPoint];
  const lower = [...pts].reverse().find((x) => x < setPoint);
  const upper = pts.find((x) => x > setPoint);
  const cands = [lower, upper].filter((x): x is number => x !== undefined).map((x) => asFound[x]);
  return cands.sort((a, b) => Math.abs(b) - Math.abs(a))[0];
}

export function worst(asFound: AsFound): number {
  return Object.values(asFound).sort((a, b) => Math.abs(b) - Math.abs(a))[0];
}

export function triage(p: Parameter, evidence: Evidence[], failing: Evidence, asFound: AsFound, runs: Run[], methods: Method[]) {
  const from = lastGoodBefore(evidence, failing);
  if (!from) throw new Error('No passing evidence covering this parameter before the failing result');
  const a = ms(from.at);
  const b = ms(failing.at);
  const tol = (m: Method) => `±${m.tolerance.toFixed(p.decimals)} ${p.unit}`;
  const items: Triaged[] = runs.map((run) => {
    const method = methods.find((m) => m.id === run.methodId)!;
    if (!(ms(run.end) >= a && ms(run.start) <= b)) {
      return { run, method, verdict: 'outside', error: null, reasonKind: 'outside', reason: 'Ran outside the suspect window' };
    }
    if (method.setPoint === null) {
      return { run, method, verdict: 'cleared', error: null, reasonKind: 'unused', reason: `Method does not use the ${p.short}` };
    }
    if (run.setPointUnknown) {
      const e = worst(asFound);
      const over = Math.abs(e) > method.tolerance;
      return {
        run, method, verdict: over ? 'affected' : 'cleared', error: e, reasonKind: 'unknown',
        reason: `Set point not recorded, so the worst error across points is used: ${fmt(e, p)} against ${tol(method)}`,
      };
    }
    const e = errorAt(asFound, method.setPoint);
    const sp = `${method.setPoint} ${p.unit}`;
    if (Math.abs(e) > method.tolerance) {
      return { run, method, verdict: 'affected', error: e, reasonKind: 'over', reason: `Set point ${sp} read ${fmt(e, p)}; the method allows ${tol(method)}` };
    }
    const pointFailed = Math.abs(e) > p.limit;
    return pointFailed
      ? { run, method, verdict: 'cleared', error: e, reasonKind: 'wider', reason: `The method allows ${tol(method)}, wider than the ${fmt(e, p)} error at ${sp}` }
      : { run, method, verdict: 'cleared', error: e, reasonKind: 'within', reason: `Set point ${sp} read ${fmt(e, p)}, within ${tol(method)}` };
  });
  return { window: { from, to: failing }, items };
}

export function groupBy<T>(list: T[], key: (t: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of list) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return [...map.entries()];
}
