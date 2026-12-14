// Instrument health, derived on read and never stored (PLAN: Health). One implementation for the board, the calendar,
// the instrument page and the Rovo actions.
import { isGoodAt } from '../../domain/impact';
import type { EvidenceEvent, Health, Instrument, InstrumentParameter } from '../../domain/types';
import { daysBetween } from '../lab/tz';

/** Highest first: the first rule that holds names the instrument's health. */
export const HEALTH_ORDER: readonly Health[] = ['locked', 'out_of_service', 'overdue', 'due_soon', 'pending_result', 'ok'];

/**
 * A calibration visit that was recorded without results ("calibration done, certificate pending"): the newest calibration
 * event has no numbers, and no calibration with numbers came after it.
 */
export function pendingVisit(evidence: EvidenceEvent[]): EvidenceEvent | null {
  const calibrations = evidence.filter((e) => e.kind === 'calibration').sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  const newest = calibrations[0];
  return newest && newest.results.length === 0 ? newest : null;
}

export interface HealthInput {
  instrument: Pick<Instrument, 'status' | 'calibrationDue'>;
  /** Today in the lab zone, YYYY-MM-DD. */
  today: string;
  reminderLeadDays: number;
  /** Omit when the evidence is not at hand (calendar): a pending visit is then not detected. */
  evidence?: EvidenceEvent[];
}

export interface HealthResult {
  health: Health;
  /** Days until calibration is due, negative when overdue. */
  daysToDue: number;
}

export function deriveHealth(i: HealthInput): HealthResult {
  const daysToDue = daysBetween(i.today, i.instrument.calibrationDue);
  let health: Health;
  if (i.instrument.status === 'locked') health = 'locked';
  else if (i.instrument.status === 'out_of_service' || i.instrument.status === 'retired') health = 'out_of_service';
  else if (daysToDue < 0) health = 'overdue';
  else if (daysToDue <= i.reminderLeadDays) health = 'due_soon';
  else if (i.evidence && pendingVisit(i.evidence)) health = 'pending_result';
  else health = 'ok';
  return { health, daysToDue };
}

export interface GoodPoint { point: number | null; evidenceId: string; kind: 'calibration' | 'check'; checkCode: string | null; measuredAt: string }

export interface LastGood {
  parameterKey: string;
  label: string;
  /** The newest evidence that shows the parameter good at at least one of its points; null when there is none on record. */
  evidenceId: string | null;
  kind: 'calibration' | 'check' | null;
  checkCode: string | null;
  measuredAt: string | null;
  /** True when that same event shows every point good. */
  coversAllPoints: boolean;
  /** Per calibrated point, the newest evidence that showed it good (the 40 °C check does not vouch for 60 °C). */
  points: (GoodPoint | { point: number | null; evidenceId: null })[];
}

/** Last good evidence per parameter, from calibrations and intermediate checks that cover the point (engine rule: isGoodAt). */
export function lastGoodEvidence(instrument: Pick<Instrument, 'parameters'>, evidence: EvidenceEvent[], asOf?: string): LastGood[] {
  const limit = asOf ? Date.parse(asOf) : Infinity;
  const ordered = evidence.filter((e) => Date.parse(e.measuredAt) <= limit).sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt) || (a.id < b.id ? 1 : -1));
  return instrument.parameters.map((p: InstrumentParameter): LastGood => {
    const pts: (number | null)[] = p.points.length ? p.points : [null];
    const points = pts.map((pt) => {
      const e = ordered.find((x) => isGoodAt(x, p, pt));
      return e
        ? { point: pt, evidenceId: e.id, kind: e.kind, checkCode: e.checkCode ?? null, measuredAt: e.measuredAt }
        : { point: pt, evidenceId: null as null };
    });
    const primary = ordered.find((x) => pts.some((pt) => isGoodAt(x, p, pt))) ?? null;
    return {
      parameterKey: p.key, label: p.label,
      evidenceId: primary?.id ?? null, kind: primary?.kind ?? null, checkCode: primary?.checkCode ?? null, measuredAt: primary?.measuredAt ?? null,
      coversAllPoints: !!primary && pts.every((pt) => isGoodAt(primary, p, pt)),
      points,
    };
  });
}
