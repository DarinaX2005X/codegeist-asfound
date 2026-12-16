// The result being typed: certificate values per parameter and point, as strings while typed, turned into the
// engine's trigger on every keystroke. Validation says what is wrong at the field and keeps what was typed.
import type { Coverage, EvidenceEvent, InstrumentParameter, PointResult } from '@domain/impact';
import type { CheckDefinition } from '@domain/types';
import { fromLocal } from './time';

export type Kind = 'calibration' | 'check';
export type Side = 'found' | 'left';

export interface Draft {
  kind: Kind;
  checkCode: string;
  measured: string;                 // "2026-12-13 10:00", lab time
  certificateRef: string;
  /** values[parameterKey][point] = { found, left } as typed */
  values: Record<string, Record<string, { found: string; left: string }>>;
  /** pass/fail mark for a check without numbers */
  outcome: 'pass' | 'fail';
}

export const pointKey = (p: number | null) => (p === null ? 'null' : String(p));

export function parseNumber(s: string): number | null {
  const t = s.trim().replace(/[−–]/g, '-').replace(',', '.').replace(/\s+/g, '');
  if (t === '' ) return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
  return Number(t);
}

/** Points of a parameter that this kind of result measures. */
export function pointsFor(p: InstrumentParameter, kind: Kind, check: CheckDefinition | undefined): (number | null)[] {
  const all: (number | null)[] = p.points.length ? p.points : [null];
  if (kind === 'calibration') return all;
  const c = check?.covers.find((x) => x.parameterKey === p.key);
  if (!c) return [];
  return c.points ?? all;
}

export interface Validated {
  trigger: EvidenceEvent | null;     // null when nothing typed yet
  errors: Record<string, string>;    // field key -> message; keys: measured, `${param}.${point}.${side}`
  measuredAt: string | null;
  filled: number;
}

export function validate(draft: Draft, params: InstrumentParameter[], checks: CheckDefinition[], ctx: { instrumentId: string; labId: string; tz: string; id: string; now: number }): Validated {
  const errors: Record<string, string> = {};
  const measuredAt = fromLocal(draft.measured, ctx.tz);
  if (!draft.measured.trim()) errors.measured = 'Enter when the values were measured.';
  else if (!measuredAt) errors.measured = 'Write it as 2026-12-13 10:00, in lab time.';
  else if (Date.parse(measuredAt) > ctx.now + 60000) errors.measured = 'This time is in the future. Enter when the values were measured.';

  const check = checks.find((c) => c.code === draft.checkCode);
  if (draft.kind === 'check' && !check) errors.checkCode = 'Choose which check this is.';

  const covers: Coverage[] = [];
  const results: PointResult[] = [];
  let filled = 0;
  for (const p of params) {
    const pts = pointsFor(p, draft.kind, check);
    if (!pts.length) continue;
    covers.push({ parameterKey: p.key, points: draft.kind === 'calibration' ? null : (check?.covers.find((c) => c.parameterKey === p.key)?.points ?? null) });
    for (const pt of pts) {
      const v = draft.values[p.key]?.[pointKey(pt)] ?? { found: '', left: '' };
      const found = parseNumber(v.found);
      const left = parseNumber(v.left);
      const k = `${p.key}.${pointKey(pt)}`;
      if (Number.isNaN(found)) errors[`${k}.found`] = 'Enter a number, like +1.4';
      else if (found !== null && Math.abs(found) > p.acceptanceLimit * 50) errors[`${k}.found`] = `That is ${Math.round(Math.abs(found) / p.acceptanceLimit)} times the limit. Check the unit.`;
      if (Number.isNaN(left)) errors[`${k}.left`] = 'Enter a number, like +0.1';
      if (found !== null && !Number.isNaN(found)) filled++;
      if ((found !== null && !Number.isNaN(found)) || (left !== null && !Number.isNaN(left))) {
        results.push({
          parameterKey: p.key, point: pt,
          asFoundError: found !== null && !Number.isNaN(found) ? found : null,
          asLeftError: left !== null && !Number.isNaN(left) ? left : null,
        });
      }
    }
  }

  // A blank calibration cell cannot certify a point or parameter.
  if (draft.kind === 'calibration') {
    covers.splice(0, covers.length, ...params.flatMap(p => {
      const tested = results.filter(r=>r.parameterKey===p.key && r.asFoundError!==null);
      if (!tested.length) return [];
      return [{parameterKey:p.key, points: p.points.length ? tested.map(r=>r.point!).filter(x=>x!==null) : null}];
    }));
  }
  const numbersFail = results.some((r) => {
    const p = params.find((x) => x.key === r.parameterKey)!;
    return typeof r.asFoundError === 'number' && Math.abs(r.asFoundError) > p.acceptanceLimit + 1e-9;
  });
  const markOnly = draft.kind === 'check' && results.length === 0;
  const outcome: 'pass' | 'fail' = numbersFail || (markOnly && draft.outcome === 'fail') ? 'fail' : 'pass';
  const usable = !errors.measured && !errors.checkCode && covers.length > 0 && (filled > 0 || markOnly);
  const trigger: EvidenceEvent | null = usable && measuredAt ? {
    id: ctx.id, labId: ctx.labId, instrumentId: ctx.instrumentId, kind: draft.kind,
    checkCode: draft.kind === 'check' ? draft.checkCode : undefined,
    measuredAt, outcome, covers, results,
  } : null;
  return { trigger, errors, measuredAt, filled };
}

export function fieldErrorsFromServer(field: string | undefined, message: string): Record<string, string> {
  if (!field) return {};
  if (field === 'measuredAt') return { measured: message };
  const m = /^results\.([^.]+)\.([^.]+)$/.exec(field);
  if (m) return { [`${m[1]}.${m[2]}.found`]: message };
  if (field === 'checkCode') return { checkCode: message };
  return { form: message };
}
