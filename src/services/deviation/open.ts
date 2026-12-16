// deviation.open (PLAN impact mechanism step 8 a-c) and the recompute that adds runs to an open deviation (step 7).
// No multi-statement transactions: each step is one idempotent statement over persisted state, and calling open again
// repairs a half-done open (lock, displaced bookings) instead of duplicating anything.
import { chainRuns, type ChainResult } from '../../domain/chain';
import type { RunVerdict } from '../../domain/impact';
import { AppError } from '../../domain/result';
import type { Artifact, ArtifactKind, Deviation, DeviationRun, LabId } from '../../domain/types';
import type { Store } from '../../store/store';
import { computeAssessment, saveAssessment, staleness, type Assessment } from '../evidence/assess';
import { deviationForTrigger } from '../evidence/record';
import { FAR_FUTURE, ms, stableId } from '../evidence/util';
import { chainLockReason, lockReason } from './text';

export const opKeyOf = (deviationId: string, kind: ArtifactKind, ownerId = '', projectKey = '') => `${deviationId}:${kind}:${ownerId}:${projectKey}`;

export function artifactRow(labId: LabId, deviationId: string, kind: ArtifactKind, now: string, ownerId: string | null = null, projectKey: string | null = null): Artifact {
  const opKey = opKeyOf(deviationId, kind, ownerId ?? '', projectKey ?? '');
  return {
    id: stableId('art', opKey), labId, deviationId, kind, opKey, ownerId, projectKey, status: 'pending', leaseUntil: null,
    externalKey: null, externalId: null, url: null, errorCode: null, errorMessage: null, attempts: 0, updatedAt: now,
  };
}

/** Every run the assessment examined: the root's, then each chain level's. */
export function allRuns(a: Assessment): RunVerdict[] {
  if (a.chain) return chainRuns(a.chain);
  return a.runs;
}

const toDeviationRun = (r: RunVerdict): DeviationRun => ({
  bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey,
  disposition: null, justification: '', decidedBy: null, decidedAt: null, rowVersion: 1,
});

/** One owner issue per owner and project with affected runs, then the JSM request, then the report (it links the keys). */
export function plannedArtifacts(labId: LabId, deviationId: string, runs: RunVerdict[], now: string): Artifact[] {
  const pairs = [...new Set(runs.filter((r) => r.verdict === 'affected').map((r) => `${r.ownerId}\u0000${r.projectKey}`))].sort();
  return [
    ...pairs.map((k) => { const [o, p] = k.split('\u0000'); return artifactRow(labId, deviationId, 'owner_issue', now, o, p); }),
    artifactRow(labId, deviationId, 'jsm_request', now),
    artifactRow(labId, deviationId, 'confluence_report', now),
  ];
}

export interface OpenPayload { triggerEventId?: unknown; assessmentId?: unknown }

export async function openDeviation(store: Store, labId: LabId, payload: OpenPayload, accountId: string | null, now: string): Promise<Deviation> {
  if (typeof payload.triggerEventId !== 'string' || !payload.triggerEventId) throw new AppError('invalid_input', 'Which failing result should the deviation be opened for?', { field: 'triggerEventId' });
  const trigger = await store.getEvidence(labId, payload.triggerEventId);
  if (!trigger) throw new AppError('not_found', 'This result is not recorded in this lab.', { field: 'triggerEventId' });

  const existing = await deviationForTrigger(store, labId, trigger.id);
  if (existing) {
    await secure(store, labId, existing, now);
    return (await store.getDeviation(labId, existing.id)) ?? existing;
  }
  if (trigger.outcome !== 'fail') throw new AppError('trigger_not_failing', 'This result passed, so there is nothing to open a deviation for.');

  const assessment = (typeof payload.assessmentId === 'string' && payload.assessmentId
    ? await store.getAssessment(labId, payload.assessmentId)
    : await store.latestAssessmentForTrigger(labId, trigger.id)) as Assessment | null;
  if (!assessment || assessment.triggerEventId !== trigger.id) throw new AppError('not_found', 'The assessment for this result was not found. Recompute it, then open the deviation.', { field: 'assessmentId' });
  const { stale } = await staleness(store, labId, trigger, assessment);
  if (stale) {
    throw new AppError('stale', 'Runs, methods or checks of this instrument changed after the assessment. Recompute it and review the runs, then open the deviation.', { details: { assessmentId: assessment.id } });
  }

  const id = stableId('dev', labId, trigger.id);
  const runs = allRuns(assessment);
  for (let attempt = 0; attempt < 5; attempt++) {
    const number = await store.nextDeviationNumber(labId);
    const draft: Deviation = {
      id, labId, number, instrumentId: trigger.instrumentId, triggerEventId: trigger.id, assessmentId: assessment.id, status: 'opening',
      openedBy: accountId, openedAt: now, closedAt: null, closedBy: null, rowVersion: 1,
      runs: runs.map(toDeviationRun), artifacts: plannedArtifacts(labId, id, runs, now),
    };
    let created: { created: boolean; deviation: Deviation };
    try {
      created = await store.createDeviation(draft);
    } catch (e) {
      // Another deviation took this number a moment ago: take the next one.
      if (/number/i.test(e instanceof Error ? e.message : String(e)) && attempt < 4) continue;
      throw e;
    }
    await secure(store, labId, created.deviation, now);
    return (await store.getDeviation(labId, created.deviation.id)) ?? created.deviation;
  }
  throw new AppError('internal', 'Could not give the deviation a number. Try again.', { retryable: true });
}

/** Lock the failed instrument (and the chain's questioned ones) and mark their upcoming bookings displaced. Idempotent. */
export async function secure(store: Store, labId: LabId, dev: Deviation, now: string): Promise<{ locked: string[]; displaced: string[] }> {
  if (dev.status === 'closed') return { locked: [], displaced: [] };
  const a = (await store.getAssessment(labId, dev.assessmentId)) as Assessment | null;
  if (!a) return { locked: [], displaced: [] };
  const targets: { id: string; reason: (insName: string) => string }[] = [];
  const root = await store.getInstrument(labId, dev.instrumentId);
  if (root) targets.push({ id: root.id, reason: () => lockReason(dev.number, root, a.failures) });
  for (const l of (a.chain as ChainResult | null)?.levels ?? []) {
    if (l.depth > 0 && l.lock && !targets.some((t) => t.id === l.instrumentId)) targets.push({ id: l.instrumentId, reason: () => chainLockReason(dev.number, a.chain!, l.instrumentId) });
  }
  const locked: string[] = [];
  for (const t of targets) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const ins = await store.getInstrument(labId, t.id);
      if (!ins) break;
      if (ins.status === 'locked') { if (ins.lockedByDeviationId === dev.id) locked.push(ins.id); break; }
      if (ins.status !== 'in_service') break; // out of service or retired already refuses bookings
      const done = await store.updateInstrumentStatus(labId, ins.id, { status: 'locked', lockReason: t.reason(ins.name).slice(0, 1000), lockedByDeviationId: dev.id }, ins.rowVersion);
      if (done) { locked.push(ins.id); break; }
    }
  }
  const displaced: string[] = [];
  if (locked.length) {
    const upcoming = await store.bookingsInRange(labId, now, FAR_FUTURE, locked);
    for (const b of upcoming) {
      if (b.status !== 'booked' || ms(b.start) <= ms(now) || b.displacedByDeviationId) continue;
      let cur = b;
      for (let attempt = 0; attempt < 2; attempt++) {
        const done = await store.updateBooking({ ...cur, displacedByDeviationId: dev.id }, cur.rowVersion);
        if (done) { displaced.push(b.id); break; }
        const fresh = await store.getBooking(labId, b.id);
        if (!fresh || fresh.status !== 'booked' || fresh.displacedByDeviationId) break;
        cur = fresh;
      }
    }
  }
  return { locked, displaced };
}

/**
 * impact.recompute: a new assessment from current inputs. When the result already has an open deviation, runs it did not
 * have are added to it (with an owner issue for a new owner and project); runs it has keep their snapshot.
 */
export async function recompute(store: Store, labId: LabId, eventId: string, now: string): Promise<{ assessment: Assessment; addedRuns: string[]; changedRuns: string[]; newArtifacts: string[] }> {
  const trigger = await store.getEvidence(labId, eventId);
  if (!trigger) throw new AppError('not_found', 'This result is not recorded in this lab.', { field: 'eventId' });
  if (trigger.outcome !== 'fail') throw new AppError('trigger_not_failing', 'This result passed, so it has no impact to compute.');
  const assessment = await saveAssessment(store, await computeAssessment(store, labId, trigger, now));
  const dev = await deviationForTrigger(store, labId, trigger.id);
  if (!dev || dev.status === 'closed') return { assessment, addedRuns: [], changedRuns: [], newArtifacts: [] };

  const runs = allRuns(assessment);
  const have = new Map(dev.runs.map((r) => [r.bookingId, r]));
  const added = runs.filter((r) => !have.has(r.bookingId));
  const changed = runs.filter((r) => have.has(r.bookingId) && have.get(r.bookingId)!.verdict !== r.verdict).map((r) => r.bookingId);
  if (added.length) await store.addDeviationRuns(labId, dev.id, added.map(toDeviationRun));
  const existingOps = new Set(dev.artifacts.map((a) => a.opKey));
  const fresh = plannedArtifacts(labId, dev.id, added, now).filter((a) => a.kind === 'owner_issue' && !existingOps.has(a.opKey));
  if (fresh.length) {
    await store.insertArtifacts(fresh);
    if (dev.status === 'open') await store.updateDeviationStatus(labId, dev.id, { status: 'opening' }, dev.rowVersion);
  }
  await secure(store, labId, (await store.getDeviation(labId, dev.id)) ?? dev, now);
  return { assessment, addedRuns: added.map((r) => r.bookingId), changedRuns: changed, newArtifacts: fresh.map((a) => a.id) };
}
