// evidence.record and the impact view's reads (PLAN impact mechanism steps 1-2 and 7).
// Numbers decide pass/fail; a "fail" mark only counts for covered parameters entered without numbers. A passing result is
// saved as evidence with no assessment; a failing one stores an immutable assessment with its inputHash.
import { isGoodAt, type Coverage, type PointResult } from '../../domain/impact';
import { AppError } from '../../domain/result';
import type { Deviation, EvidenceEvent, Instrument, InstrumentParameter, LabId } from '../../domain/types';
import type { Store } from '../../store/store';
import { plusMinusU, signedU, plainU } from '../../report/format';
import { chainData, computeAssessment, loadInstrumentData, saveAssessment, staleness, type Assessment } from './assess';
import { canonical, isDuplicate, ms, stableId } from './util';

export interface RecordPayload {
  instrumentId?: unknown;
  kind?: unknown;
  checkCode?: unknown;
  measuredAt?: unknown;
  covers?: unknown;
  results?: unknown;
  outcome?: unknown;
  certificateRef?: unknown;
  note?: unknown;
  usedReferenceIds?: unknown;
  visitId?: unknown;
}

export type RecordedEvent = EvidenceEvent & { usedReferenceIds?: string[] };

export interface RecordResult {
  event: RecordedEvent;
  assessment: Assessment | null;
  message?: string;
  duplicate?: boolean;
  unlocked?: string[];
}

const EPS = 1e-9;
const samePoint = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= EPS);
const bad = (message: string, field: string) => new AppError('invalid_input', message, { field });
const paramList = (i: Instrument) => i.parameters.map((p) => `${p.label} (${p.key})`).join(', ');
const pointsText = (p: InstrumentParameter) => (p.points.length ? `${p.points.join(', ')}${p.setPointUnit ?? p.unit ? ` ${p.setPointUnit ?? p.unit}` : ''}` : 'no named points');
const pointKey = (pt: number | null) => (pt === null ? 'null' : String(pt));

function str(v: unknown, field: string, max = 300): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw bad(`${field} must be text.`, field);
  const t = v.trim();
  if (t.length > max) throw bad(`${field} is longer than ${max} characters.`, field);
  return t || undefined;
}

function num(v: unknown, field: string, label: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${label} must be a number.`, field);
  return v;
}

export interface ValidEvidence {
  instrument: Instrument;
  kind: 'calibration' | 'check';
  checkCode?: string;
  measuredAt: string;
  covers: Coverage[];
  results: PointResult[];
  outcome: 'pass' | 'fail';
  certificateRef?: string;
  note?: string;
  usedReferenceIds: string[];
  visitId?: string;
}

/** Validates a result against the instrument; every message names the field and is ready to show. */
export function validateEvidence(instrument: Instrument, p: RecordPayload, now: string): ValidEvidence {
  const kind = p.kind;
  if (kind !== 'calibration' && kind !== 'check') throw bad('Choose whether this is a calibration or a check.', 'kind');

  if (typeof p.measuredAt !== 'string' || Number.isNaN(Date.parse(p.measuredAt))) throw new AppError('invalid_time', 'Enter when the values were measured.', { field: 'measuredAt' });
  const measuredAt = new Date(p.measuredAt).toISOString();
  if (ms(measuredAt) > ms(now) + 5 * 60e3) throw new AppError('invalid_time', 'The measurement time is in the future. Enter when the values were actually measured.', { field: 'measuredAt' });
  if (ms(measuredAt) < Date.parse('2000-01-01T00:00:00Z')) throw new AppError('invalid_time', 'The measurement time is too far in the past.', { field: 'measuredAt' });

  const checkCode = str(p.checkCode, 'checkCode', 32);
  const def = checkCode ? instrument.checks.find((c) => c.code.toLowerCase() === checkCode.toLowerCase()) : undefined;
  if (checkCode && !def) {
    const known = instrument.checks.map((c) => c.code).join(', ');
    throw bad(`${instrument.name} has no check ${checkCode}.${known ? ` Its checks: ${known}.` : ''}`, 'checkCode');
  }

  const byKey = new Map(instrument.parameters.map((x) => [x.key, x]));
  const param = (key: unknown, field: string): InstrumentParameter => {
    const k = typeof key === 'string' ? key : '';
    const found = byKey.get(k);
    if (!found) throw bad(`${instrument.name} has no calibrated parameter "${k || '(empty)'}". Its parameters: ${paramList(instrument)}.`, field);
    return found;
  };

  // Results
  if (p.results !== undefined && !Array.isArray(p.results)) throw bad('Results must be a list.', 'results');
  const results: PointResult[] = [];
  for (const raw of (p.results ?? []) as Record<string, unknown>[]) {
    const pk = typeof raw?.parameterKey === 'string' ? raw.parameterKey : '';
    const fieldBase = `results.${pk || '?'}.${pointKey(typeof raw?.point === 'number' ? raw.point : null)}`;
    const prm = param(raw?.parameterKey, fieldBase);
    let point: number | null = raw.point === undefined || raw.point === null || raw.point === '' ? null : (raw.point as number);
    if (point !== null && (typeof point !== 'number' || !Number.isFinite(point))) throw bad('The calibrated point must be a number.', fieldBase);
    if (prm.points.length) {
      if (point === null) {
        if (prm.points.length !== 1) throw bad(`Choose the calibrated point of ${prm.label.toLowerCase()} (${pointsText(prm)}).`, fieldBase);
        point = prm.points[0];
      }
      if (!prm.points.some((x) => samePoint(x, point))) throw bad(`${plainU(point, prm.setPointUnit ?? prm.unit)} is not a calibrated point of ${prm.label.toLowerCase()} (${pointsText(prm)}).`, fieldBase);
    } else if (point !== null) {
      throw bad(`${prm.label} has no named points; leave the point empty.`, fieldBase);
    }
    const field = `results.${prm.key}.${pointKey(point)}`;
    if (results.some((r) => r.parameterKey === prm.key && samePoint(r.point, point))) throw bad(`${prm.label} at ${point ?? 'its point'} is entered twice.`, field);
    const asFoundError = num(raw.asFoundError, field, 'The as-found error');
    const asLeftError = num(raw.asLeftError, field, 'The as-left error');
    if (asFoundError === null && asLeftError === null) continue; // an empty row of the form
    results.push({ parameterKey: prm.key, point, asFoundError, ...(asLeftError !== null ? { asLeftError } : {}) });
  }

  // Coverage: given, else the check's definition, else every parameter that has results (a calibration covers it whole).
  let covers: Coverage[];
  if (Array.isArray(p.covers) && p.covers.length) {
    covers = (p.covers as Record<string, unknown>[]).map((c) => {
      const prm = param(c?.parameterKey, `covers.${String(c?.parameterKey ?? '?')}`);
      if (c.points === null || c.points === undefined) return { parameterKey: prm.key, points: null };
      if (!Array.isArray(c.points)) throw bad('Covered points must be a list.', `covers.${prm.key}`);
      const pts = (c.points as unknown[]).map((x) => {
        if (typeof x !== 'number' || !prm.points.some((y) => samePoint(y, x))) throw bad(`${String(x)} is not a calibrated point of ${prm.label.toLowerCase()} (${pointsText(prm)}).`, `covers.${prm.key}`);
        return x;
      });
      return { parameterKey: prm.key, points: pts.length ? [...new Set(pts)].sort((a, b) => a - b) : null };
    });
  } else if (def) {
    covers = def.covers.map((c) => ({ parameterKey: c.parameterKey, points: c.points }));
  } else {
    covers = [...new Set(results.map((r) => r.parameterKey))].map((k) => (kind === 'calibration' ? { parameterKey: k, points: null } : { parameterKey: k, points: [...new Set(results.filter((r) => r.parameterKey === k && r.point !== null).map((r) => r.point as number))] }))
      .map((c) => ({ parameterKey: c.parameterKey, points: c.points && c.points.length ? c.points : null }));
  }
  // A result for a parameter outside the coverage widens the coverage to that point.
  for (const r of results) {
    const c = covers.find((x) => x.parameterKey === r.parameterKey);
    if (!c) covers.push({ parameterKey: r.parameterKey, points: r.point === null ? null : [r.point] });
    else if (c.points && r.point !== null && !c.points.some((x) => samePoint(x, r.point))) c.points = [...c.points, r.point].sort((a, b) => a - b);
  }
  if (!covers.length) throw bad('Enter at least one as-found value, or say which parameters the check covers.', 'results');

  // Outcome: numbers decide.
  const numericFail = results.some((r) => typeof r.asFoundError === 'number' && Math.abs(r.asFoundError) > byKey.get(r.parameterKey)!.acceptanceLimit + EPS);
  const withoutNumbers = covers.filter((c) => !results.some((r) => r.parameterKey === c.parameterKey && typeof r.asFoundError === 'number'));
  let outcome: 'pass' | 'fail';
  if (numericFail) outcome = 'fail';
  else if (withoutNumbers.length) {
    if (p.outcome !== 'pass' && p.outcome !== 'fail') {
      const names = withoutNumbers.map((c) => byKey.get(c.parameterKey)!.label.toLowerCase()).join(', ');
      throw bad(`No as-found value for ${names}. Enter the values, or mark the ${kind} as passed or failed.`, 'outcome');
    }
    outcome = p.outcome;
  } else outcome = 'pass';

  let usedReferenceIds: string[] = [];
  if (p.usedReferenceIds !== undefined && p.usedReferenceIds !== null) {
    if (!Array.isArray(p.usedReferenceIds) || p.usedReferenceIds.some((x) => typeof x !== 'string' || !x.trim() || x.length > 64)) throw bad('References used must be a list of ids.', 'usedReferenceIds');
    usedReferenceIds = [...new Set((p.usedReferenceIds as string[]).map((x) => x.trim()))].filter((x) => x !== instrument.id).slice(0, 20);
  }

  return {
    instrument, kind, checkCode: def?.code ?? checkCode, measuredAt, covers, results, outcome,
    certificateRef: str(p.certificateRef, 'certificateRef'), note: str(p.note, 'note', 2000), usedReferenceIds, visitId: str(p.visitId, 'visitId', 64),
  };
}

/** "Column oven temperature reads +0.9 °C at 40 °C, inside ±1.0 °C. Recorded as passing evidence." */
export function passingMessage(instrument: Instrument, e: EvidenceEvent): string {
  let worst: { r: PointResult; p: InstrumentParameter; ratio: number } | null = null;
  for (const r of e.results) {
    const p = instrument.parameters.find((x) => x.key === r.parameterKey);
    if (!p || typeof r.asFoundError !== 'number') continue;
    const ratio = Math.abs(r.asFoundError) / (p.acceptanceLimit || 1);
    if (!worst || ratio > worst.ratio) worst = { r, p, ratio };
  }
  if (!worst) return `${instrument.name}: ${e.kind === 'check' ? e.checkCode ?? 'check' : 'calibration'} marked as passed. Recorded as passing evidence.`;
  const at = worst.r.point === null ? '' : ` at ${plainU(worst.r.point, worst.p.setPointUnit ?? worst.p.unit)}`;
  return `${worst.p.label} reads ${signedU(worst.r.asFoundError as number, worst.p.unit)}${at}, inside ${plusMinusU(worst.p.acceptanceLimit, worst.p.unit)}. Recorded as passing evidence.`;
}

const contentOf = (e: { kind: string; checkCode?: string; measuredAt: string; covers: Coverage[]; results: PointResult[]; outcome: string }) =>
  canonical({ kind: e.kind, checkCode: e.checkCode ?? null, measuredAt: new Date(e.measuredAt).toISOString(), covers: e.covers, results: e.results, outcome: e.outcome });

type CompletingStore = Store & {
  completeEvidence?: (labId: LabId, id: string, patch: Partial<RecordedEvent>) => Promise<EvidenceEvent | null>;
};

export async function recordEvidence(store: Store, labId: LabId, payload: RecordPayload, accountId: string | null, now: string): Promise<RecordResult> {
  if (typeof payload.instrumentId !== 'string' || !payload.instrumentId) throw bad('Choose the instrument.', 'instrumentId');
  const instrument = await store.getInstrument(labId, payload.instrumentId);
  if (!instrument) throw new AppError('not_found', `There is no instrument ${payload.instrumentId} in this lab.`, { field: 'instrumentId' });
  const v = validateEvidence(instrument, payload, now);

  const event: RecordedEvent = {
    id: stableId('ev', labId, instrument.id, v.kind, v.checkCode ?? '', v.measuredAt),
    labId, instrumentId: instrument.id, kind: v.kind, ...(v.checkCode ? { checkCode: v.checkCode } : {}), measuredAt: v.measuredAt,
    recordedAt: now, recordedByAccountId: accountId, outcome: v.outcome, covers: v.covers, results: v.results,
    ...(v.certificateRef ? { certificateRef: v.certificateRef } : {}), ...(v.note ? { note: v.note } : {}),
    ...(v.usedReferenceIds.length ? { usedReferenceIds: v.usedReferenceIds } : {}),
  };

  // A pending visit (a calibration recorded without results) is completed in place when the store can do it in one statement.
  let saved: RecordedEvent | null = null;
  if (v.visitId) {
    const visit = await store.getEvidence(labId, v.visitId);
    if (!visit || visit.kind !== 'calibration' || v.kind !== 'calibration' || visit.instrumentId !== instrument.id) throw bad('The calibration visit was not found on this instrument.', 'visitId');
    if (visit.results.length === 0 && (store as CompletingStore).completeEvidence) {
      const done = await (store as CompletingStore).completeEvidence!(labId, visit.id, { ...event, id: visit.id, measuredAt: visit.measuredAt });
      if (done) saved = done as RecordedEvent;
      else {
        const current = await store.getEvidence(labId, visit.id);
        if (current && contentOf(current) === contentOf({ ...event, measuredAt: visit.measuredAt })) return replay(store, labId, instrument, current);
        throw new AppError('stale', 'This calibration visit was completed a moment ago with other values. Review it before recording again.', { details: { current } });
      }
    } else if (visit.results.length > 0) {
      if (contentOf(visit) === contentOf({ ...event, measuredAt: visit.measuredAt })) return replay(store, labId, instrument, visit);
      throw new AppError('stale', 'This calibration visit already has results. Review them before recording again.', { details: { current: visit } });
    }
  }

  if (!saved) {
    const existing = await store.getEvidence(labId, event.id);
    if (existing) return sameOrConflict(store, labId, instrument, existing, event);
    try {
      await store.insertEvidence([event]);
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      const again = await store.getEvidence(labId, event.id);
      if (!again) throw e;
      return sameOrConflict(store, labId, instrument, again, event);
    }
    saved = event;
  }

  if (saved.outcome === 'pass') {
    const unlocked = await unlockIfRestored(store, labId, instrument.id, now);
    return { event: saved, assessment: null, message: passingMessage(instrument, saved), ...(unlocked.length ? { unlocked } : {}) };
  }
  const assessment = await saveAssessment(store, await computeAssessment(store, labId, saved, now));
  return { event: saved, assessment };
}

async function sameOrConflict(store: Store, labId: LabId, instrument: Instrument, existing: EvidenceEvent, incoming: RecordedEvent): Promise<RecordResult> {
  if (contentOf(existing) === contentOf(incoming)) return replay(store, labId, instrument, existing);
  const what = existing.kind === 'check' ? `${existing.checkCode ?? 'check'}` : 'calibration';
  throw new AppError('stale', `A ${what} of ${instrument.name} measured at this time is already recorded with other values. Open it, or correct the measurement time if this is another visit.`, { details: { current: existing } });
}

/** The same visit recorded twice (double click, two tabs): the first one's event and assessment. */
async function replay(store: Store, labId: LabId, instrument: Instrument, existing: EvidenceEvent): Promise<RecordResult> {
  if (existing.outcome === 'pass') return { event: existing, assessment: null, message: passingMessage(instrument, existing), duplicate: true };
  let assessment = (await store.latestAssessmentForTrigger(labId, existing.id)) as Assessment | null;
  if (!assessment) assessment = await saveAssessment(store, await computeAssessment(store, labId, existing, existing.recordedAt));
  return { event: existing, assessment, duplicate: true };
}

/** What has to be shown good again before an instrument locked by a deviation may be used: failing and questioned points. */
export function pointsToRestore(a: Assessment, instrumentId: string): { parameterKey: string; point: number | null }[] {
  if (a.instrumentId === instrumentId) return a.failures.flatMap((f) => f.failingPoints.map((w) => ({ parameterKey: f.parameterKey, point: w.point })));
  const level = a.chain?.levels.find((l) => l.instrumentId === instrumentId && l.lock);
  if (!level) return [];
  const seen = new Set<string>();
  return level.questioned.filter((q) => !q.valid).map((q) => ({ parameterKey: q.parameterKey, point: q.point }))
    .filter((x) => (seen.has(`${x.parameterKey}|${x.point}`) ? false : (seen.add(`${x.parameterKey}|${x.point}`), true)));
}

/** Good evidence after `since` for every point; the visit's own as-left counts for the root instrument. */
export function restoredBy(instrument: Instrument, evidence: RecordedEvent[], needs: { parameterKey: string; point: number | null }[], since: string, trigger?: EvidenceEvent, distrusted: string[] = []): boolean {
  return needs.every((n) => {
    const p = instrument.parameters.find((x) => x.key === n.parameterKey);
    if (!p) return true;
    if (trigger && trigger.instrumentId === instrument.id) {
      const r = trigger.results.find((x) => x.parameterKey === n.parameterKey && samePoint(x.point, n.point));
      if (r && typeof r.asLeftError === 'number' && Math.abs(r.asLeftError) <= p.acceptanceLimit + EPS) return true;
    }
    return evidence.some((e) => ms(e.measuredAt) > ms(since) && (!trigger || e.id !== trigger.id)
      && !(e.usedReferenceIds ?? []).some((r) => distrusted.includes(r)) && isGoodAt(e, p, n.point));
  });
}

/**
 * A passing result on an instrument still locked by a closed deviation: unlock when every failing (or questioned) point is
 * now shown good. Open deviations keep their lock until closure.
 */
export async function unlockIfRestored(store: Store, labId: LabId, instrumentId: string, now: string): Promise<string[]> {
  const ins = await store.getInstrument(labId, instrumentId);
  if (!ins || ins.status !== 'locked' || !ins.lockedByDeviationId) return [];
  const dev = await store.getDeviation(labId, ins.lockedByDeviationId);
  if (!dev || dev.status !== 'closed') return [];
  if (!(await isRestored(store, labId, dev, ins))) return [];
  const done = await store.updateInstrumentStatus(labId, ins.id, { status: 'in_service', lockReason: null, lockedByDeviationId: null }, ins.rowVersion);
  void now;
  return done ? [ins.id] : [];
}

export async function isRestored(store: Store, labId: LabId, dev: Deviation, ins: Instrument): Promise<boolean> {
  const a = (await store.getAssessment(labId, dev.assessmentId)) as Assessment | null;
  const trigger = await store.getEvidence(labId, dev.triggerEventId);
  if (!a || !trigger) return false;
  const needs = pointsToRestore(a, ins.id);
  const evidence = (await store.listEvidence(labId, ins.id)) as RecordedEvent[];
  const distrusted = a.chain?.totals.locked ?? [a.instrumentId];
  return restoredBy(ins, evidence, needs, trigger.measuredAt, ins.id === trigger.instrumentId ? trigger : undefined, distrusted.filter((x) => x !== ins.id));
}

// ---- Reads for the impact view

export async function impactInputs(store: Store, labId: LabId, payload: { instrumentId?: unknown; measuredAt?: unknown }, now: string) {
  if (typeof payload.instrumentId !== 'string' || !payload.instrumentId) throw bad('Choose the instrument.', 'instrumentId');
  if (payload.measuredAt !== undefined && (typeof payload.measuredAt !== 'string' || Number.isNaN(Date.parse(payload.measuredAt)))) {
    throw new AppError('invalid_time', 'Enter when the values were measured.', { field: 'measuredAt' });
  }
  const d = await loadInstrumentData(store, labId, payload.instrumentId);
  const related = await chainData(store, labId, d.instrument);
  const references = related.evidence.some(e=>e.usedReferenceIds?.includes(d.instrument.id)) ? related : undefined;
  return { instrument: d.instrument, evidence: d.evidence, bookings: d.bookings, methods: d.methods, assessedAt: now, references };
}

export interface ImpactView {
  timeZone: string;
  event: RecordedEvent;
  instrument: Instrument;
  assessment: Assessment | null;
  stale: boolean;
  currentHash?: string;
  deviation: { id: string; number: string; status: Deviation['status'] } | null;
  people: { id: string; name: string; role: string }[];
  projects: { key: string; name: string }[];
  methods: { id: string; name: string }[];
  bookings: unknown[];
  evidence: RecordedEvent[];
  instruments: { id: string; name: string; status: string }[];
}

export async function deviationForTrigger(store: Store, labId: LabId, triggerEventId: string): Promise<Deviation | null> {
  return (await store.listDeviations(labId)).find((d) => d.triggerEventId === triggerEventId) ?? null;
}

export async function impactView(store: Store, labId: LabId, eventId: string, fresh?: Assessment): Promise<ImpactView> {
  const event = (await store.getEvidence(labId, eventId)) as RecordedEvent | null;
  if (!event) throw new AppError('not_found', 'This result is not recorded in this lab.', { field: 'eventId' });
  const d = await loadInstrumentData(store, labId, event.instrumentId);
  const assessment = fresh ?? ((await store.latestAssessmentForTrigger(labId, eventId)) as Assessment | null);
  let stale = false;
  let currentHash: string | undefined;
  if (assessment && !fresh) ({ stale, currentHash } = await staleness(store, labId, event, assessment));
  const dev = await deviationForTrigger(store, labId, eventId);
  const [people, projects, instruments] = await Promise.all([store.listPeople(labId), store.listProjects(labId), store.listInstruments(labId)]);

  // Every booking the view refers to: root runs, chain runs, upcoming ones.
  const ids = new Set<string>([
    ...(assessment?.runs ?? []).map((r) => r.bookingId),
    ...(assessment?.upcomingBookingIds ?? []),
    ...(assessment?.chain?.levels ?? []).flatMap((l) => [...(l.assessment?.runs ?? []).map((r) => r.bookingId), ...(l.lock ? l.assessment?.upcomingBookingIds ?? [] : [])]),
  ]);
  const local = new Map(d.bookings.map((b) => [b.id, b]));
  const bookings = await Promise.all([...ids].map(async (id) => local.get(id) ?? store.getBooking(labId, id)));

  return {
    timeZone: (await store.getLab(labId))?.timeZone ?? 'UTC',
    event, instrument: d.instrument, assessment, stale, ...(currentHash ? { currentHash } : {}),
    deviation: dev ? { id: dev.id, number: dev.number, status: dev.status } : null,
    people: people.map((p) => ({ id: p.id, name: p.name, role: p.role })),
    projects: projects.map((p) => ({ key: p.key, name: p.name })),
    methods: d.methods,
    bookings: bookings.filter(Boolean),
    evidence: d.evidence as RecordedEvent[],
    instruments: instruments.map((i) => ({ id: i.id, name: i.name, status: i.status })),
  };
}
