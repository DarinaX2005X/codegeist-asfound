// Every verdict the engine gives, said as a sentence a QA reviewer could paste into a report, and as a short line
// for tight places. The facts come from the engine's Reason; nothing is decided here.
import type { InstrumentParameter, Reason } from '@domain/impact';
import type { ReasonKind } from '../../kit/domain/triage';
import { day } from '../../kit/object/time';

export interface ReasonCtx {
  param: InstrumentParameter;
  decimals: number;
  methodName: string | null;
  /** Signed as-found error of the trigger at a calibrated point. */
  errorAt: (point: number | null) => number | null;
  /** The evidence that proved a point good last (window start), local time and title, for "proven good" reasons. */
  provenBy: (point: number | null) => { title: string; at: string } | null;
}

export const decimalsFor = (p: Pick<InstrumentParameter, 'acceptanceLimit'>) => {
  const l = Math.abs(p.acceptanceLimit);
  return l >= 1 ? 1 : l >= 0.1 ? 2 : 3;
};

export function signed(v: number, unit: string, decimals: number) {
  const s = v > 0 ? '+' : v < 0 ? '−' : '±';
  return `${s}${Math.abs(v).toFixed(decimals)}\u00a0${unit}`;
}
export const plusMinus = (v: number, unit: string, decimals: number) => `±${Math.abs(v).toFixed(decimals)}\u00a0${unit}`;

/** A calibrated point with its own unit: "40 °C", "1.0 mL/min", "254 nm". */
export function pointLabel(p: InstrumentParameter, point: number | null) {
  if (point === null) return 'its single point';
  const unit = p.setPointUnit ?? p.unit;
  const digits = Number.isInteger(point) ? 0 : String(point).split('.')[1]?.length ?? 1;
  return `${point.toFixed(digits)}\u00a0${unit}`;
}

/** Plain noun for the parameter inside a sentence: "column oven", "flow accuracy". */
export function shortName(p: Pick<InstrumentParameter, 'label'>) {
  return p.label.replace(/\s+temperature$/i, '').replace(/^./, (c) => c.toLowerCase());
}

/** The calibrated point whose error the engine applied. */
export function pointUsed(r: Reason, ctx: ReasonCtx): number | null {
  const used = r.pointsUsed ?? [];
  if (r.error === undefined) return used[0] ?? null;
  return used.find((u) => {
    const e = ctx.errorAt(u);
    return e !== null && Math.abs(Math.abs(e) - Math.abs(r.error!)) < 1e-9;
  }) ?? used[0] ?? null;
}

export function reasonKind(r: Reason): ReasonKind {
  switch (r.code) {
    case 'exceeds_tolerance': return r.setPoint === null || r.setPoint === undefined ? 'unknown' : 'over';
    case 'within_tolerance': return r.pointFailed ? 'wider' : 'within';
    case 'not_used_by_method': return 'unused';
    case 'set_point_proven_good': return 'proven';
    default: return 'conservative';
  }
}

export function reasonSentence(r: Reason, ctx: ReasonCtx): string {
  const { param: p, decimals: d } = ctx;
  const method = ctx.methodName ?? 'The method';
  const pt = pointUsed(r, ctx);
  const at = pointLabel(p, pt);
  const err = r.error !== undefined ? signed(r.error, p.unit, d) : '';
  const tol = r.tolerance !== undefined ? plusMinus(r.tolerance, p.unit, d) : '';
  const sp = r.setPoint !== undefined && r.setPoint !== null ? pointLabel(p, r.setPoint) : null;
  const between = (r.pointsUsed?.length ?? 0) === 2 && sp !== null;
  switch (r.code) {
    case 'exceeds_tolerance':
      if (sp === null) return `No set point was recorded for this run, so the worst calibrated point counts: ${err} at ${at}, more than the ${tol} that ${method} allows.`;
      if (between) return `Its set point of ${sp} lies between ${pointLabel(p, r.pointsUsed![0])} and ${pointLabel(p, r.pointsUsed![1])}; the larger error, ${err} at ${at}, is more than the ${tol} that ${method} allows.`;
      return `At its set point of ${sp} the calibration found ${err}, more than the ${tol} that ${method} allows.`;
    case 'within_tolerance':
      if (r.pointFailed) return `The calibration found ${err} at ${at}, but ${method} allows ${tol}, so this result stands.`;
      return `At its set point of ${sp ?? at} the calibration found ${err}, within the ${tol} that ${method} allows.`;
    case 'not_used_by_method':
      return `${method} does not use the ${shortName(p)}, so the failure does not touch this run.`;
    case 'set_point_proven_good': {
      const by = ctx.provenBy(pt);
      return by
        ? `The ${by.title.toLowerCase()} on ${day(by.at)} proved ${at} good after this run, so the failure at ${at} does not reach it.`
        : `Evidence after this run proved ${at} good, so the failure does not reach it.`;
    }
    case 'no_requirement_on_record':
      return `${method} says nothing about the ${shortName(p)}, so the run is treated as affected until its owner decides.`;
    case 'no_method_recorded':
      return 'No method is recorded for this run, so it is treated as affected until its owner decides.';
    default:
      return 'The failure was recorded without values, so every run since the last good evidence is treated as affected.';
  }
}

export function reasonShort(r: Reason, ctx: ReasonCtx): string {
  const { param: p, decimals: d } = ctx;
  const pt = pointUsed(r, ctx);
  const at = pointLabel(p, pt);
  const err = r.error !== undefined ? signed(r.error, p.unit, d) : '';
  const tol = r.tolerance !== undefined ? plusMinus(r.tolerance, p.unit, d) : '';
  switch (r.code) {
    case 'exceeds_tolerance':
      return r.setPoint === null || r.setPoint === undefined ? `No set point recorded, worst point ${err} at ${at}` : `${err} at ${at}, method allows ${tol}`;
    case 'within_tolerance':
      return r.pointFailed ? `Method allows ${tol}, wider than ${err}` : `${err} at ${at}, within ${tol}`;
    case 'not_used_by_method': return `Method does not use the ${shortName(p)}`;
    case 'set_point_proven_good': {
      const by = ctx.provenBy(pt);
      return by ? `${at} proven good on ${day(by.at)}, after this run` : `${at} proven good after this run`;
    }
    case 'no_requirement_on_record': return `No ${shortName(p)} requirement on record`;
    case 'no_method_recorded': return 'No method on record';
    default: return 'Failure recorded without values';
  }
}
