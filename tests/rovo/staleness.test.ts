import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordEvidence } from '../../src/services/evidence/record';
import { staleness } from '../../src/services/evidence/assess';
import { recompute } from '../../src/services/deviation/open';
import { showImpact, openDeviation } from '../../src/rovo/actions';
import { setStore } from '../../src/store';
import { at, NOW, s5Store, w010Trigger } from '../deviation/fixtures';

test('late downstream run invalidates the whole trace and prevents opening a stale deviation', async () => {
  const store = await s5Store();
  setStore(store);
  const t = w010Trigger(0.18);
  const { assessment, event } = await recordEvidence(store, 'sample', { instrumentId: t.instrumentId, kind: 'calibration',
    measuredAt: t.measuredAt, results: t.results, covers: t.covers }, 'acc', NOW);
  assert.ok(assessment?.chain);
  const run = await store.getBooking('sample', 'P01');
  assert.ok(run);
  const caller = { principal: { accountId: 'acc' } };
  const spec = { lab:'sample', instrument:'W-010' };
  assert.equal(assessment.chain.totals.affected, 11);
  await store.insertBookings([{ ...run, id:'tomorrow', status:'booked', start:at(1, '14:00'), end:at(1, '16:00') }]);
  assert.equal((await staleness(store, 'sample', event, assessment)).stale, false);
  await store.insertBookings([{ ...run, id:'late-record', start:at(-3, '14:00'), end:at(-3, '16:00') }]);
  assert.equal((await staleness(store, 'sample', event, assessment)).stale, true);
  assert.equal((await showImpact({ ...spec, compareError: 0.09 }, caller)).code, 'stale');
  assert.equal((await openDeviation({ ...spec, assessmentId:assessment.id, confirmed:true }, caller)).code, 'stale');
  assert.equal((await store.listDeviations('sample')).length, 0);
  const next = await recompute(store, 'sample', event.id, NOW);
  assert.notEqual(next.assessment.id, assessment.id);
  assert.equal(next.assessment.chain?.totals.affected, 12);
  assert.equal((await staleness(store, 'sample', event, next.assessment)).stale, false);
});
