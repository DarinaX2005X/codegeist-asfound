// Plain sentences for the report: one place that turns engine reasons and windows into words a QA reviewer can paste.
import type { InstrumentParameter, Reason } from '../domain/impact';
import { plain, plainU, plusMinusU, signedU, withUnit } from './format';

export interface ParamInfo {
  label: string;
  unit: string;
  pointUnit: string;
  decimals: number;
}

export function paramInfo(p: InstrumentParameter | undefined, fallbackUnit = ''): ParamInfo {
  return { label: p?.label ?? 'the parameter', unit: p?.unit ?? fallbackUnit, pointUnit: p?.setPointUnit ?? p?.unit ?? fallbackUnit, decimals: 1 };
}

const lower = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
export const lowerLabel = lower;

/** The set point as it reads in a sentence: "set point 40 °C", "no set point recorded". */
function setPointText(r: Reason, pi: ParamInfo): string {
  return r.setPoint === null || r.setPoint === undefined ? 'The set point was not recorded' : `Set point ${plainU(r.setPoint, pi.pointUnit)}`;
}

/** Affected or cleared in one sentence, with the numbers the verdict rests on. */
export function reasonSentence(r: Reason, pi: ParamInfo): string {
  const tol = r.tolerance !== undefined ? plusMinusU(r.tolerance, r.unit) : '';
  const err = r.error !== undefined ? signedU(r.error, r.unit) : '';
  const used = r.pointsUsed ?? [];
  const unknownSp = r.setPoint === null || r.setPoint === undefined;
  const between = !unknownSp && used.length === 2;
  switch (r.code) {
    case 'exceeds_tolerance': {
      if (unknownSp) {
        return `The set point was not recorded, so the largest error across the calibrated points (${err}) applies. It exceeds the method tolerance ${tol}.`;
      }
      if (between) {
        return `Set point ${plainU(r.setPoint as number, pi.pointUnit)} lies between the ${plain(used[0])} and ${plainU(used[1], pi.pointUnit)} points; the larger error (${err}) applies and exceeds the method tolerance ${tol}.`;
      }
      return `${setPointText(r, pi)} reads ${err}, which exceeds the method tolerance ${tol}.`;
    }
    case 'within_tolerance': {
      if (r.pointFailed) {
        return `Method tolerance ${tol} is wider than the ${err} error.`;
      }
      if (unknownSp) return `The largest error (${err}) is inside the method tolerance ${tol}.`;
      return `${setPointText(r, pi)} reads ${err}, inside the method tolerance ${tol}.`;
    }
    case 'not_used_by_method':
      return `The method does not use ${lower(pi.label)}.`;
    case 'set_point_proven_good':
      return `${setPointText(r, pi)} was shown good by a later check, so the failure at that point does not reach this run.`;
    case 'no_requirement_on_record':
      return `The method has no requirement for ${lower(pi.label)} on record, so the run is treated as affected.`;
    case 'no_method_recorded':
      return err ? `No method is recorded for this run, so it is treated as affected (error ${err}).` : 'No method is recorded for this run, so it is treated as affected.';
    case 'failure_without_values':
      return `The failure was recorded without values, so every run in the window is treated as affected.`;
    default:
      return '';
  }
}

export const toleranceCell = (r: Reason): string =>
  r.tolerance !== undefined ? `±${Math.abs(r.tolerance).toFixed(Math.max(1, (String(r.tolerance).split('.')[1] ?? '').length))}` : '';

export { withUnit };
