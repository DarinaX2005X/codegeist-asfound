// Server-side assessment (PLAN impact mechanism steps 3-7): inputs read from the store, the engine, the reference chain,
// and the stored, immutable result. The browser preview runs the same engine on `impactInputs`; the server never trusts it.
import { assessImpact, failingPoints, isGoodAt, type EvidenceEvent as EngineEvidence, type ImpactAssessment } from '../../domain/impact';
import { traceChain, type ChainEvidence, type ChainResult } from '../../domain/chain';
import type { Booking, EvidenceEvent, Instrument, LabId, Method, StoredAssessment } from '../../domain/types';
import { AppError } from '../../domain/result';
import type { Store } from '../../store/store';
import { canonical, FAR_FUTURE, isDuplicate, ms, stableId } from './util';

/** What the store keeps for an assessment: the engine output, the chain, and the wall-clock time it was computed. */
export type Assessment = StoredAssessment & { chain: ChainResult | null; computedAt: string };

export interface InstrumentData {
  instrument: Instrument;
  evidence: EvidenceEvent[];
  bookings: Booking[];   // every booking of the instrument except cancelled / no-show, history and future
  methods: Method[];
}

export async function loadInstrumentData(store: Store, labId: LabId, instrumentId: string): Promise<InstrumentData> {
  const [instrument, evidence, bookings, methods] = await Promise.all([
    store.getInstrument(labId, instrumentId),
    store.listEvidence(labId, instrumentId),
    store.bookingsInWindow(labId, instrumentId, null, FAR_FUTURE),
    store.listMethods(labId),
  ]);
  if (!instrument) throw new AppError('not_found', `There is no instrument ${instrumentId} in this lab.`, { field: 'instrumentId' });
  return { instrument, evidence, bookings, methods };
}

const within = (e: number | null | undefined, limit: number) => typeof e === 'number' && Math.abs(e) <= limit + 1e-9;

/**
 * The time the engine treats as "now" for the window end. A failure that was not adjusted keeps its window open until the
 * assessment, unless good evidence recorded later (a passing check measured after the failure, entered before it) already
 * shows every failing point good again: then the window ends at that evidence. Never later than `now`.
 */
export function effectiveAssessedAt(instrument: Instrument, trigger: EngineEvidence, evidence: EngineEvidence[], now: string): string {
  const failing = failingPoints(instrument, trigger);
  let cap = -Infinity;
  for (const [key, pts] of failing) {
    const p = instrument.parameters.find((x) => x.key === key)!;
    const adjusted = pts.every((fp) => within(trigger.results.find((r) => r.parameterKey === key && r.point === fp.point)?.asLeftError, p.acceptanceLimit));
    if (adjusted) continue;
    for (const fp of pts) {
      const later = evidence
        .filter((e) => e.id !== trigger.id && e.instrumentId === instrument.id && ms(e.measuredAt) > ms(trigger.measuredAt))
        .sort((a, b) => ms(a.measuredAt) - ms(b.measuredAt))
        .find((e) => isGoodAt(e, p, fp.point));
      if (!later) return now;
      cap = Math.max(cap, ms(later.measuredAt));
    }
  }
  if (cap === -Infinity || cap >= ms(now)) return now;
  return new Date(cap).toISOString();
}

/** Engine run with the server's rules: window cap, upcoming bookings relative to the wall clock, hash over past runs only. */
export function runEngine(data: InstrumentData, trigger: EngineEvidence, now: string): ImpactAssessment {
  const assessedAt = effectiveAssessedAt(data.instrument, trigger, data.evidence, now);
  // Only bookings that started by the window end take part (and enter the hash): a new future booking does not make an
  // assessment out of date. Upcoming bookings are listed against the wall clock.
  const past = data.bookings.filter((b) => ms(b.start) <= ms(assessedAt));
  const a = assessImpact({ instrument: data.instrument, trigger, evidence: data.evidence, bookings: past, methods: data.methods, assessedAt });
  a.upcomingBookingIds = data.bookings.filter((b) => b.status === 'booked' && ms(b.start) > ms(now)).map((b) => b.id);
  return a;
}

// Keep large labs from issuing every SQL query at once.
async function collect<T>(ids: string[], load: (id: string) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 8) {
    for (const batch of await Promise.all(ids.slice(i, i + 8).map(load))) {
      for (const row of batch) rows.push(row);
    }
  }
  return rows;
}

/** Instruments whose evidence names any reference: the only ones a chain can reach. */
export async function chainData(store: Store, labId: LabId, root: Instrument) {
  const instruments = await store.listInstruments(labId);
  const ids = instruments.filter(i => i.id !== root.id).map(i => i.id);
  const evidence = await collect<ChainEvidence>(ids, id => store.listEvidence(labId, id));
  // Only read run logs reachable from this reference. Cycles terminate at the first repeat.
  const reachable = new Set([root.id]);
  for (const reference of reachable) {
    for (const e of evidence) if (e.usedReferenceIds?.includes(reference)) reachable.add(e.instrumentId);
  }
  reachable.delete(root.id);
  const bookings = await collect([...reachable], id => store.bookingsInWindow(labId, id, null, FAR_FUTURE));
  return { instruments, evidence, bookings };
}

export async function computeAssessment(store: Store, labId: LabId, trigger: EvidenceEvent, now: string, data?: InstrumentData): Promise<Assessment> {
  const d = data ?? await loadInstrumentData(store, labId, trigger.instrumentId);
  const a = runEngine(d, trigger, now);
  let chain: ChainResult | null = null;
  const cd = await chainData(store, labId, d.instrument);
  if (cd.evidence.some((e) => (e.usedReferenceIds ?? []).includes(d.instrument.id))) {
    chain = traceChain({
      root: { instrument: d.instrument, trigger, assessment: a },
      instruments: cd.instruments, evidence: [...cd.evidence, ...d.evidence], bookings: cd.bookings, methods: d.methods, assessedAt: now,
    });
  }
  // The root hash alone misses a late run on a downstream instrument. Fingerprint the
  // actual reviewed evidence, bounds and verdicts. Exclude unrelated future bookings,
  // which are handled separately by secure() at lock time. SQL input_hash is 16 chars.
  const inputHash = chain && chain.levels.length > 1
    ? stableId('chain', a.inputHash, chain.version, canonical(chain.levels.slice(1).map(level => ({
        id: level.instrumentId, via: level.questionedBy, status: level.status, bound: level.bound,
        questioned: level.questioned, window: level.window, closing: level.closingEvidence,
        failures: level.assessment?.failures, runs: level.assessment?.runs,
      })))).slice(-16)
    : a.inputHash;
  return { ...a, inputHash, id: stableId('as', labId, trigger.id, inputHash), labId, chain, computedAt: now };
}

/** Stores an assessment; the same inputs give the same id, so a repeat returns the stored one. */
export async function saveAssessment(store: Store, a: Assessment): Promise<Assessment> {
  const existing = await store.getAssessment(a.labId, a.id);
  if (existing) return existing as Assessment;
  try {
    await store.insertAssessment(a);
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    return ((await store.getAssessment(a.labId, a.id)) as Assessment) ?? a;
  }
  return a;
}

/** Out of date when the inputs, recomputed at the stored window end, hash differently. */
export async function staleness(store: Store, labId: LabId, trigger: EvidenceEvent, stored: StoredAssessment): Promise<{ stale: boolean; currentHash: string }> {
  const asOf = (stored as Partial<Assessment>).computedAt ?? stored.assessedAt;
  const a = await computeAssessment(store, labId, trigger, asOf);
  return { stale: a.inputHash !== stored.inputHash, currentHash: a.inputHash };
}
