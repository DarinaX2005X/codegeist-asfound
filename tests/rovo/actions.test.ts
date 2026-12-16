import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookInstrument, instrumentStatus, openDeviation, recordDisposition, reportResult, showImpact, whatsDue } from '../../src/rovo/actions';
import { setStore } from '../../src/store';
import { setAtlassian } from '../../src/adapters/atlassian/client';
import { fakeAtlassian } from '../../scripts/judge/fake-atlassian';
import { recordEvidence } from '../../src/services/evidence/record';
import { HPLC3, NOW, at, hplc3Store, s5Store, visitPayload, w010Trigger } from '../deviation/fixtures';

const caller = { principal: { accountId: 'qa-test' } };
const hplc = { instrument: 'hplc-3', lab: 'sample' };
const confirmed = { ...hplc, confirmed: true };
async function init() {
  const store = await hplc3Store();
  const site = fakeAtlassian();
  setAtlassian(site.client);
  setStore(store);
  return { store, site };
}

test('missing identity, ambiguous labs and fabricated consent fail closed', async () => {
  const { store } = await init();
  await store.insertInstruments([{ ...HPLC3, labId: 'main' }]);
  assert.equal((await instrumentStatus({ ...hplc, accountId: 'pretend', context: caller }, {})).code, 'forbidden');
  assert.equal((await instrumentStatus({ instrument: 'HPLC-3' }, caller)).code, 'invalid_input');
  assert.equal((await reportResult({ ...confirmed, confirmed: 'true' }, caller)).code, 'forbidden');
  assert.equal((await bookInstrument({ ...confirmed, lab: undefined }, caller)).code, 'invalid_input');
  assert.equal((await whatsDue({ lab: 'sample', withinDays: -1 }, caller)).code, 'invalid_input');
  assert.equal((await store.listEvidence('main', 'HPLC-3')).length, 0);
});

test('booking follows the available slot, attributes the caller, deduplicates and reports conflict', async () => {
  const { store } = await init();
  const start = new Date(Date.now() + 3 * 86400e3).toISOString();
  await store.updateInstrumentDue('sample', HPLC3.id, '2099-01-01', 1);
  const query = { ...hplc, start, durationMinutes: 60 };
  const available = await instrumentStatus(query, caller);
  assert.equal((available.data as {available: boolean}).available, true);
  const reserve = { ...query, project: 'stab', samples: 'S01, S02', ownerId: 'priya', confirmed: true };
  const saved = await bookInstrument(reserve, caller);
  assert.ok(saved.ok, saved.message);
  const booking = await store.getBooking('sample', (saved.data as {bookingId: string}).bookingId);
  assert.equal(booking?.createdByAccountId, 'qa-test');
  assert.notEqual(booking?.ownerId, 'priya');
  assert.deepEqual(booking?.samples, ['S01', 'S02']);
  const repeated = await bookInstrument(reserve, caller);
  assert.equal((repeated.data as {deduplicated:boolean}).deduplicated, true);
  const conflict = await bookInstrument(reserve, { accountId: 'second-person' });
  assert.equal(conflict.code, 'overlap');
  const busy = await instrumentStatus(query, caller);
  assert.equal((busy.data as {available: boolean}).available, false);
  assert.equal((busy.data as {nextFree: {start:string}}).nextFree.start, booking?.end);
  assert.equal((await bookInstrument({ ...reserve, start: '2027-02-31T09:00Z' }, caller)).code, 'invalid_time');
});

test('one passing point is never evidence that all points passed', async () => {
  const { store } = await init();
  const measuredAt = new Date(Date.now() - 3600e3).toISOString();
  const args = { ...confirmed, measuredAt, parameter: 'column_oven_temp', asFoundError: 0.4 };
  assert.equal((await reportResult(args, caller)).code, 'invalid_input');
  const saved = await reportResult({ ...args, point: 40 }, caller);
  assert.ok(saved.ok, saved.message);
  const event = await store.getEvidence('sample', (saved.data as {eventId:string}).eventId);
  assert.deepEqual(event?.covers, [{ parameterKey: 'column_oven_temp', points: [40] }]);
  assert.equal(event?.recordedByAccountId, 'qa-test');
  assert.equal((await reportResult({ ...args, point: 40, asFoundError: -1.2 }, caller)).code, 'stale');
});

test('what-if 1.4 to 2.2 adds two runs without mutating the assessment or opening a deviation', async () => {
  const { store, site } = await init();
  const initial = await recordEvidence(store, 'sample', visitPayload(1.4), 'analyst', NOW);
  const before = await showImpact(hplc, caller);
  assert.ok(before.ok, before.message);
  const compare = await showImpact({ ...hplc, parameter: 'Column oven temperature', point: 40, compareError: 2.2 }, caller);
  assert.ok(compare.ok, compare.message);
  const d = compare.data as { recordedAffected:number; hypotheticalAffected:number; entered: {run:string}[]; exited: unknown[] };
  assert.deepEqual([d.recordedAffected, d.hypotheticalAffected, d.entered.length, d.exited.length], [9, 11, 2, 0]);
  for (const {run} of d.entered) assert.equal(initial.assessment?.runs.find(r => r.bookingId === run)?.verdict, 'cleared');
  const passed = await showImpact({ ...hplc, compareError: 0.9 }, caller);
  assert.equal((passed.data as { hypotheticalAffected:number }).hypotheticalAffected, 0);
  assert.deepEqual(await store.latestAssessmentForTrigger('sample', initial.event.id), initial.assessment);
  assert.deepEqual(await store.listDeviations('sample'), []);
  assert.deepEqual(site.created(), { issues: 0, requests: 0, pages: 0 });
});

test('reference chain comparison re-evaluates downstream records and releases PIP-200 in the scenario only', async () => {
  const store = await s5Store();
  setStore(store);
  const t = w010Trigger(0.18);
  await recordEvidence(store, 'sample', { instrumentId: 'W-010', kind: 'calibration', measuredAt: t.measuredAt, results: t.results, covers: t.covers }, 'acc', NOW);
  const compare = await showImpact({ lab:'sample', instrument:'W-010', compareError: 0.09 }, caller);
  assert.ok(compare.ok, compare.message);
  const d = compare.data as { recordedAffected:number; hypotheticalAffected:number; recommendedLocksAtRecordedError:string[]; hypotheticalLocks:string[] };
  assert.deepEqual([d.recordedAffected, d.hypotheticalAffected], [11, 5]);
  assert.ok(d.recommendedLocksAtRecordedError.includes('PIP-200') && !d.hypotheticalLocks.includes('PIP-200'));
});

test('record to review to owner decision uses the exact saved assessment and never duplicates the fan-out', async () => {
  const { site, store } = await init();
  const result = await reportResult({ ...confirmed, parameter: 'column_oven_temp', point: 40, asFoundError: 1.4, measuredAt: at(-1, '10:00') }, caller);
  assert.ok(result.ok, result.message);
  const impact = result.data as {assessmentId:string; runs:{run:string;verdict:string}[]};
  assert.equal((await openDeviation({ ...confirmed, assessmentId:'stale' }, caller)).code, 'stale');
  assert.equal((await store.listDeviations('sample')).length, 0);
  const opened = await openDeviation({ ...confirmed, assessmentId:impact.assessmentId }, caller);
  assert.ok(opened.ok, opened.message);
  const key = (opened.data as {deviation:string}).deviation;
  const created = site.created();
  assert.ok(created.issues > 0 && created.pages === 1 && created.requests === 1);
  assert.ok(site.calls.every(c => c.as === 'user'));
  assert.ok((await openDeviation({ ...confirmed, assessmentId:impact.assessmentId }, caller)).ok);
  assert.deepEqual(site.created(), created);
  assert.equal((await store.getInstrument('sample','HPLC-3'))?.status, 'locked');
  const read = await showImpact({ deviation:key.toLowerCase(), lab:'sample' }, caller);
  assert.ok(read.ok);
  const run = impact.runs.find(r => r.verdict === 'affected')!.run;
  const decide = { lab:'sample', confirmed:true, deviation:key, run, disposition:'accept' };
  assert.equal((await recordDisposition(decide, caller)).code, 'invalid_input');
  const saved = await recordDisposition({ ...decide, disposition:'retest' }, caller);
  assert.ok(saved.ok, saved.message);
  assert.equal((await recordDisposition({ ...decide, disposition:'discard' }, caller)).code, 'stale');
  const dev = await store.getDeviationByNumber('sample', key);
  assert.equal(dev?.runs.find(r => r.bookingId === run)?.decidedBy, 'qa-test');
});
