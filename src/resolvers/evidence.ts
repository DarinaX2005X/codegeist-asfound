// Resolvers of the 'evidence' area (02.1.1). Keys and payloads: PLAN.md "UI ↔ backend", plus impact.get / impact.recompute
// for the impact route (agreed with 02.2):
//   evidence.record   { instrumentId, kind, checkCode?, measuredAt, covers?, results, outcome?, certificateRef?, note?, usedReferenceIds?, visitId? }
//                     → { event, assessment: StoredAssessment & { chain, computedAt } | null, message?, duplicate?, unlocked? }
//   impact.inputs     { instrumentId, measuredAt? } → ImpactInput minus trigger (for the live preview in the browser)
//   impact.get        { eventId } → { event, instrument, assessment, stale, currentHash?, deviation, people, projects, methods, bookings, evidence, instruments }
//   impact.recompute  { eventId } → same as impact.get with a new assessment, plus { addedRuns, changedRuns, newArtifacts }
import type { Definitions } from './index';
import { getStore } from '../store';
import { AppError } from '../domain/result';
import { impactInputs, impactView, recordEvidence } from '../services/evidence/record';
import { recompute } from '../services/deviation/open';

const eventIdOf = (p: Record<string, unknown>) => {
  const id = p.eventId ?? p.triggerEventId;
  if (typeof id !== 'string' || !id) throw new AppError('invalid_input', 'Which result?', { field: 'eventId' });
  return id;
};

export const definitions: Definitions = {
  'evidence.record': async ({ payload, labId, accountId }) => recordEvidence(await getStore(), labId, payload, accountId, new Date().toISOString()),
  'impact.inputs': async ({ payload, labId }) => impactInputs(await getStore(), labId, payload, new Date().toISOString()),
  'impact.get': async ({ payload, labId }) => impactView(await getStore(), labId, eventIdOf(payload)),
  'impact.recompute': async ({ payload, labId }) => {
    const store = await getStore();
    const r = await recompute(store, labId, eventIdOf(payload), new Date().toISOString());
    const view = await impactView(store, labId, eventIdOf(payload), r.assessment);
    return { ...view, addedRuns: r.addedRuns, changedRuns: r.changedRuns, newArtifacts: r.newArtifacts };
  },
};
