// Domain records and the engine's assessment -> what the kit's evidence trace draws. No triage rule lives here:
// verdicts, windows and reasons come from assessImpact (src/domain/impact.ts via @domain). Times become the lab's
// wall clock because the kit's time helpers read wall-clock strings.
import { isGoodAt, type Booking, type EvidenceEvent, type ImpactAssessment, type Instrument, type InstrumentParameter, type Method, type Reason, type RunVerdict } from '@domain/impact';
import type { CheckDefinition } from '@domain/types';
import type { Evidence as KEvidence, Method as KMethod, Parameter as KParameter, PointWindow as KWindow, Triaged } from '../../kit/domain/triage';
import { toLocal } from './time';
import { decimalsFor, pointUsed, reasonKind, reasonSentence, reasonShort, shortName, type ReasonCtx } from './reasons';

export interface Scene {
  tz: string;
  instrument: Instrument & { checks?: CheckDefinition[] };
  evidence: EvidenceEvent[];
  bookings: Booking[];
  methods: (Method | { id: string; name: string })[];
  people: { id: string; name: string; role?: string }[];
  projects: { key: string; name: string }[];
}

export const isFullMethod = (m: Method | { id: string; name: string } | undefined): m is Method => !!m && 'requirements' in m;

export function evidenceTitle(e: Pick<EvidenceEvent, 'kind' | 'checkCode'>, checks: CheckDefinition[] = []) {
  if (e.kind === 'calibration') return 'Calibration';
  const def = checks.find((c) => c.code === e.checkCode);
  if (def) return def.name;
  if (e.checkCode === 'SST') return 'System suitability';
  return e.checkCode ? `Check ${e.checkCode}` : 'Check';
}

export function coveredPoints(e: EvidenceEvent, p: InstrumentParameter): number[] {
  const c = e.covers.find((x) => x.parameterKey === p.key);
  if (!c) return [];
  return c.points ?? p.points;
}

export function personName(scene: Scene, id: string) {
  return scene.people.find((x) => x.id === id)?.name ?? id;
}
export function projectName(scene: Scene, key: string) {
  return scene.projects.find((x) => x.key === key)?.name ?? null;
}
export function methodName(scene: Scene, id: string | null) {
  if (!id) return null;
  return scene.methods.find((m) => m.id === id)?.name ?? id;
}

export function kitParameter(p: InstrumentParameter, tracedPoint: number): KParameter {
  const unit = p.setPointUnit ?? p.unit;
  return {
    key: p.key, label: `${p.label} at ${tracedPoint} ${unit}`, short: shortName(p), unit: p.unit, limit: p.acceptanceLimit,
    setPointUnit: unit, tracedPoint, points: p.points.length ? p.points : [tracedPoint], decimals: decimalsFor(p),
  };
}

export function kitEvidence(scene: Scene, e: EvidenceEvent, p: InstrumentParameter, traced: number, opts: { failing?: boolean } = {}): KEvidence {
  const r = e.results.find((x) => x.parameterKey === p.key && x.point === traced);
  const covers = coveredPoints(e, p);
  return {
    id: e.id,
    at: toLocal(e.measuredAt, scene.tz),
    kind: e.kind,
    checkCode: e.checkCode,
    title: evidenceTitle(e, scene.instrument.checks),
    covers,
    error: (opts.failing ? r?.asFoundError : (r?.asFoundError ?? r?.asLeftError)) ?? 0,
    pass: opts.failing ? false : covers.includes(traced) ? isGoodAt(e, p, traced) : e.outcome === 'pass',
  } as KEvidence;
}

/** The newest evidence before `before` that showed parameter p good at `point`. */
export function lastGoodAt(evidence: EvidenceEvent[], p: InstrumentParameter, point: number | null, before: string, excludeId?: string): EvidenceEvent | null {
  const t = Date.parse(before);
  return [...evidence]
    .filter((e) => e.id !== excludeId && Date.parse(e.measuredAt) < t && isGoodAt(e, p, point))
    .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0] ?? null;
}

export function reasonCtx(scene: Scene, p: InstrumentParameter, trigger: EvidenceEvent | null, methodId: string | null): ReasonCtx {
  return {
    param: p,
    decimals: decimalsFor(p),
    methodName: methodName(scene, methodId),
    errorAt: (pt) => trigger?.results.find((r) => r.parameterKey === p.key && r.point === pt)?.asFoundError ?? null,
    provenBy: (pt) => {
      if (!trigger) return null;
      const e = lastGoodAt(scene.evidence, p, pt, trigger.measuredAt, trigger.id);
      return e ? { title: evidenceTitle(e, scene.instrument.checks), at: toLocal(e.measuredAt, scene.tz) } : null;
    },
  };
}

/** The reason that speaks for parameter p, or the first one. */
export const reasonFor = (v: RunVerdict, key: string): Reason => v.reasons.find((r) => r.parameterKey === key) ?? v.reasons[0];

function kitMethod(scene: Scene, b: Booking, p: InstrumentParameter): KMethod {
  const m = scene.methods.find((x) => x.id === b.methodId);
  const req = isFullMethod(m) ? m.requirements.find((r) => r.parameterKey === p.key) : undefined;
  const sp = b.setPoints?.[p.key] ?? req?.setPoint ?? null;
  return {
    id: b.methodId ?? 'none',
    name: m?.name ?? 'No method recorded',
    setPoint: req?.tolerance === 'not_used' ? null : sp ?? (p.points[0] ?? 0),
    tolerance: typeof req?.tolerance === 'number' ? req.tolerance : 0,
  };
}

export interface TraceView {
  parameter: KParameter;
  param: InstrumentParameter;
  evidence: KEvidence[];
  items: Triaged[];
  failing?: KEvidence;
  lastGood?: KEvidence;
  windows?: KWindow[];
}

/** Everything the kit's EvidenceTrace needs for one parameter at one traced point. */
export function traceView(scene: Scene, paramKey: string, traced: number, trigger: EvidenceEvent | null, assessment: ImpactAssessment | null): TraceView {
  const param = scene.instrument.parameters.find((x) => x.key === paramKey)!;
  const parameter = kitParameter(param, traced);
  const failure = assessment?.failures.find((f) => f.parameterKey === paramKey) ?? null;
  const failing = trigger && failure ? kitEvidence(scene, trigger, param, traced, { failing: true }) : undefined;
  const others = scene.evidence.filter((e) => !trigger || e.id !== trigger.id);
  const evidence = others.map((e) => kitEvidence(scene, e, param, traced));
  // a passing draft stands on the trace as a new point; a failing one is drawn as the failure
  if (trigger && !failure) evidence.push(kitEvidence(scene, trigger, param, traced));
  if (failing) evidence.push(failing);

  const verdicts = new Map((assessment?.runs ?? []).map((v) => [v.bookingId, v]));
  const items: Triaged[] = scene.bookings
    .filter((b) => b.status !== 'cancelled' && b.status !== 'no_show')
    .map((b) => {
      const method = kitMethod(scene, b, param);
      const run = {
        id: b.id, start: toLocal(b.start, scene.tz), end: toLocal(b.end, scene.tz), person: personName(scene, b.ownerId), project: b.projectKey,
        methodId: b.methodId ?? 'none', samples: b.samples, setPointUnknown: b.setPoints?.[param.key] === null || b.setPoints?.[param.key] === undefined,
      };
      const v = verdicts.get(b.id);
      if (!v) return { run, method, verdict: 'outside', error: null, point: null, reasonKind: 'outside', reason: 'Ran outside the suspect window' } as Triaged;
      const r = reasonFor(v, param.key);
      const mine = r.parameterKey === param.key;
      const contextParam=mine?param:scene.instrument.parameters.find(p=>p.key===r.parameterKey)??param;
      const ctx = reasonCtx(scene, contextParam, trigger, b.methodId);
      return {
        run, method, verdict: v.verdict,
        error: mine && r.error !== undefined ? r.error : null,
        point: mine ? pointUsed(r, ctx) : null,
        reasonKind: reasonKind(r),
        reason: reasonSentence(r, ctx),
      } as Triaged;
    });

  let windows: KWindow[] | undefined;
  let lastGood: KEvidence | undefined;
  if (trigger && failing) {
    const synthetic = (at: string): KEvidence => ({ id: 'none', at, kind: 'check', title: 'First record on file', covers: [], error: 0, pass: true });
    const firstBooking = [...scene.bookings].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
    windows = param.points.map((point) => {
      const fw = failure!.failingPoints.find((w) => w.point === point);
      const startEv = fw
        ? (fw.startEvidenceId ? scene.evidence.find((e) => e.id === fw.startEvidenceId) ?? null : null)
        : lastGoodAt(scene.evidence, param, point, trigger.measuredAt, trigger.id);
      const from = startEv ? kitEvidence(scene, startEv, param, traced) : synthetic(toLocal(firstBooking?.start ?? trigger.measuredAt, scene.tz));
      const error = trigger.results.find((r) => r.parameterKey === param.key && r.point === point)?.asFoundError ?? 0;
      return { point, error, failed: !!fw, from, to: failing };
    });
    lastGood = windows.find((w) => w.point === traced)?.from;
  }
  return { parameter, param, evidence, items, failing, lastGood, windows };
}

/** The parameter and point to trace: the worst failing point, else the point the most evidence covers. */
export function pickTraced(scene: Scene, assessment: ImpactAssessment | null, trigger: EvidenceEvent | null): { key: string; point: number } {
  const f = assessment?.failures[0];
  if (f) {
    const worst = [...f.failingPoints].sort((a, b) => Math.abs(b.error ?? 0) - Math.abs(a.error ?? 0))[0];
    const p = scene.instrument.parameters.find((x) => x.key === f.parameterKey)!;
    return { key: f.parameterKey, point: worst.point ?? p.points[0] ?? 0 };
  }
  let best = { key: scene.instrument.parameters[0]?.key ?? '', point: scene.instrument.parameters[0]?.points[0] ?? 0, n: -1 };
  for (const p of scene.instrument.parameters) {
    for (const pt of p.points) {
      const n = scene.evidence.filter((e) => coveredPoints(e, p).includes(pt)).length;
      if (n > best.n) best = { key: p.key, point: pt, n };
    }
  }
  if (trigger) {
    // a draft that touches one parameter only: trace that one
    const keys = new Set(trigger.results.filter((r) => typeof r.asFoundError === 'number').map((r) => r.parameterKey));
    if (keys.size && !keys.has(best.key)) {
      const p = scene.instrument.parameters.find((x) => keys.has(x.key))!;
      return { key: p.key, point: p.points[0] ?? 0 };
    }
  }
  return { key: best.key, point: best.point };
}

export interface PointSummary {
  parameterKey: string;
  point: number | null;
  error: number | null;
  start: string | null;      // local
  startTitle: string | null;
  days: number | null;
  affected: number;
  examined: number;
}

/** Per failing point: where its window starts and why, how long it is and how many runs it put in question. */
export function pointSummaries(scene: Scene, assessment: ImpactAssessment, trigger: EvidenceEvent): PointSummary[] {
  const out: PointSummary[] = [];
  for (const f of assessment.failures) {
    const p = scene.instrument.parameters.find((x) => x.key === f.parameterKey);
    if (!p) continue;
    for (const w of f.failingPoints) {
      const ev = w.startEvidenceId ? scene.evidence.find((e) => e.id === w.startEvidenceId) : null;
      let affected = 0;
      let examined = 0;
      for (const v of assessment.runs) {
        const r = v.reasons.find((x) => x.parameterKey === f.parameterKey);
        if (!r || r.code === 'not_used_by_method' || r.code === 'set_point_proven_good') continue;
        const ctx = reasonCtx(scene, p, trigger, null);
        if (pointUsed(r, ctx) !== w.point) continue;
        examined++;
        if (v.verdict === 'affected' && (r.code === 'exceeds_tolerance' || r.code === 'no_requirement_on_record' || r.code === 'no_method_recorded' || r.code === 'failure_without_values')) affected++;
      }
      out.push({
        parameterKey: f.parameterKey, point: w.point, error: w.error,
        start: w.start ? toLocal(w.start, scene.tz) : null,
        startTitle: ev ? evidenceTitle(ev, scene.instrument.checks) : w.startCheckCode ? evidenceTitle({ kind: 'check', checkCode: w.startCheckCode }, scene.instrument.checks) : w.startEvidenceKind === 'calibration' ? 'Calibration' : null,
        days: w.start ? Math.max(1, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 86400000)) : null,
        affected, examined,
      });
    }
  }
  return out;
}
