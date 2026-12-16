// Resolvers of the 'deviation' area (02.1.2, 02.1.3). Atlassian calls run asUser: the person who clicked is the reporter.
//   deviation.open     { triggerEventId, assessmentId } → { deviation } (same trigger returns the existing one; stale assessment → code 'stale')
//   deviation.advance  { deviationId } → { deviation, artifacts, done } (at most one artifact per call)
//   deviation.retry    { artifactId } → { artifact } (failed → pending; call advance next)
//   deviation.get      { id } → Deviation fields at top level + { view, warnings }
//   deviation.list     { status? } → { deviations: (Deviation + light view)[] }
//   deviation.dispose  { deviationId, bookingId, disposition, justification?, expectedVersion } → { run, deviationStatus, remaining }
//                      (accept needs a justification; version conflict → 'stale' with details.current = run + decidedByName)
//   deviation.close    { deviationId, expectedVersion } → Deviation fields at top level + { view, warnings } (the judge path reads `.status`)
import type { Call, Definitions } from './index';
import { getStore } from '../store';
import { openDeviation } from '../services/deviation/open';
import { advance, retryArtifact } from '../services/deviation/advance';
import { closeDeviation, dispose } from '../services/deviation/decide';
import { deviationView, getDeviation, listDeviations } from '../services/deviation/view';
import type { Actor } from '../services/deviation/context';

const now = () => new Date().toISOString();
const actorOf = (c: Call): Actor => ({ as: 'user', accountId: c.accountId, context: c.context });
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export const definitions: Definitions = {
  'deviation.open': async ({ payload, labId, accountId }) => ({ deviation: await openDeviation(await getStore(), labId, payload, accountId, now()) }),
  'deviation.advance': async (c) => advance(await getStore(), c.labId, str(c.payload.deviationId), actorOf(c), now()),
  'deviation.retry': async ({ payload, labId }) => ({ artifact: await retryArtifact(await getStore(), labId, str(payload.artifactId), now()) }),
  'deviation.get': async (c) => getDeviation(await getStore(), c.labId, c.payload, actorOf(c)),
  'deviation.list': async ({ payload, labId }) => listDeviations(await getStore(), labId, payload),
  'deviation.dispose': async ({ payload, labId, accountId }) => dispose(await getStore(), labId, payload, accountId, now()),
  'deviation.close': async (c) => {
    const store = await getStore();
    const r = await closeDeviation(store, c.labId, str(c.payload.deviationId), c.payload.expectedVersion, actorOf(c), now());
    return deviationView(store, c.labId, r.deviation, actorOf(c), r.warnings);
  },
};
