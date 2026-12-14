// Store contract: the behaviour every Store implementation must have. Runs on MemoryStore here; the same SQL statements
// were proven on the demo site (PLAN probe 4). Fixture data is local and minimal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../../src/store';
import type { Artifact, Booking, Deviation, Instrument, Lab } from '../../src/domain/types';

const lab = (id: 'main' | 'sample'): Lab => ({ id, name: id, timeZone: 'America/New_York', isSample: id === 'sample', settings: { reminderLeadDays: 14 }, rowVersion: 1 });
const instrument = (labId: 'main' | 'sample', id: string, over: Partial<Instrument> = {}): Instrument => ({
  id, labId, name: id, model: 'Agilent 1260', serial: 'DEAAB00001', location: 'QC lab', kind: 'hplc', status: 'in_service', lockReason: null,
  lockedByDeviationId: null, calibrationIntervalDays: 180, calibrationDue: '2027-03-01', maintenanceDue: null, assetsObjectKey: null,
  parameters: [{ key: 'column_oven_temp', label: 'Column oven temperature', unit: '°C', points: [25, 40, 60], acceptanceLimit: 1 }], checks: [], rowVersion: 1, ...over,
});
const booking = (labId: 'main' | 'sample', id: string, start: string, end: string, over: Partial<Booking> = {}): Booking => ({
  id, labId, instrumentId: 'HPLC-3', ownerId: 'priya', projectKey: 'STAB', methodId: 'M-RPA-117', samples: ['S-1'], setPoints: { column_oven_temp: 40 },
  start, end, status: 'completed', source: 'sample', notes: '', displacedByDeviationId: null, createdByAccountId: null, rowVersion: 1, ...over,
});

async function seeded() {
  const s = new MemoryStore();
  await s.upsertLab(lab('main'));
  await s.upsertLab(lab('sample'));
  await s.insertInstruments([instrument('sample', 'HPLC-3'), instrument('main', 'HPLC-3'), instrument('sample', 'BAL-2', { calibrationDue: '2026-12-02' })]);
  await s.insertBookings([
    booking('sample', 'a', '2026-12-05T13:00:00Z', '2026-12-05T17:00:00Z'),
    booking('sample', 'b', '2026-12-06T13:00:00Z', '2026-12-06T17:00:00Z', { status: 'cancelled' }),
    booking('sample', 'c', '2026-12-08T13:00:00Z', '2026-12-08T17:00:00Z'),
    booking('main', 'a', '2026-12-05T13:00:00Z', '2026-12-05T17:00:00Z'),
  ]);
  return s;
}

test('window query: overlap with inclusive edges, cancelled excluded, lab isolated', async () => {
  const s = await seeded();
  assert.deepEqual((await s.bookingsInWindow('sample', 'HPLC-3', '2026-12-05T17:00:00Z', '2026-12-08T13:00:00Z')).map((b) => b.id), ['a', 'c']);
  assert.deepEqual((await s.bookingsInWindow('sample', 'HPLC-3', null, '2026-12-06T00:00:00Z')).map((b) => b.id), ['a']);
  assert.equal((await s.bookingsInWindow('main', 'HPLC-3', null, '2027-01-01T00:00:00Z')).length, 1);
});

test('conditional booking: overlap, lock and overdue refused with the reason; a free slot accepted', async () => {
  const s = await seeded();
  const overlap = await s.createBookingIfFree(booking('sample', 'x', '2026-12-05T16:00:00Z', '2026-12-05T18:00:00Z', { status: 'booked' }), '2026-12-05');
  assert.equal(overlap.refusal?.code, 'overlap');
  assert.equal(overlap.refusal?.code === 'overlap' && overlap.refusal.conflict.id, 'a');
  const touching = await s.createBookingIfFree(booking('sample', 'y', '2026-12-05T17:00:00Z', '2026-12-05T18:00:00Z', { status: 'booked' }), '2026-12-05');
  assert.equal(touching.created, true, 'a run may start when the previous one ends');
  const overdue = await s.createBookingIfFree(booking('sample', 'z', '2026-12-14T09:00:00Z', '2026-12-14T10:00:00Z', { instrumentId: 'BAL-2', status: 'booked' }), '2026-12-14');
  assert.deepEqual(overdue.refusal, { code: 'overdue', calibrationDue: '2026-12-02' });
  const ins = (await s.getInstrument('sample', 'HPLC-3'))!;
  await s.updateInstrumentStatus('sample', 'HPLC-3', { status: 'locked', lockReason: 'Column oven +1.4 °C', lockedByDeviationId: 'd1' }, ins.rowVersion);
  const locked = await s.createBookingIfFree(booking('sample', 'w', '2026-12-20T09:00:00Z', '2026-12-20T10:00:00Z', { status: 'booked' }), '2026-12-20');
  assert.equal(locked.refusal?.code, 'locked');
});

test('stale versions update nothing', async () => {
  const s = await seeded();
  const ins = (await s.getInstrument('sample', 'HPLC-3'))!;
  assert.ok(await s.updateInstrumentStatus('sample', 'HPLC-3', { status: 'locked', lockReason: 'x', lockedByDeviationId: 'd1' }, ins.rowVersion));
  assert.equal(await s.updateInstrumentStatus('sample', 'HPLC-3', { status: 'in_service', lockReason: null, lockedByDeviationId: null }, ins.rowVersion), null);
});

const artifact = (id: string, kind: Artifact['kind'], opKey: string): Artifact => ({
  id, labId: 'sample', deviationId: 'd1', kind, opKey, ownerId: null, projectKey: null, status: 'pending', leaseUntil: null, externalKey: null,
  externalId: null, url: null, errorCode: null, errorMessage: null, attempts: 0, updatedAt: '2026-12-14T09:00:00Z',
});
const deviation = (over: Partial<Deviation> = {}): Deviation => ({
  id: 'd1', labId: 'sample', number: 'DEV-001', instrumentId: 'HPLC-3', triggerEventId: 'cal-1', assessmentId: 'as1', status: 'opening',
  openedBy: 'acc', openedAt: '2026-12-14T09:00:00Z', closedAt: null, closedBy: null, rowVersion: 1,
  runs: [{ bookingId: 'a', verdict: 'affected', reasons: [], ownerId: 'priya', projectKey: 'STAB', disposition: null, justification: '', decidedBy: null, decidedAt: null, rowVersion: 1 }],
  artifacts: [artifact('a1', 'owner_issue', 'd1:owner_issue:priya:STAB'), artifact('a2', 'jsm_request', 'd1:jsm_request::'), artifact('a3', 'confluence_report', 'd1:confluence_report::')],
  ...over,
});

test('deviation is unique per trigger event; artifacts are unique per opKey', async () => {
  const s = await seeded();
  const first = await s.createDeviation(deviation());
  assert.equal(first.created, true);
  const again = await s.createDeviation(deviation({ id: 'd2', number: 'DEV-003' }));
  assert.equal(again.created, false);
  assert.equal(again.deviation.id, 'd1');
  await s.insertArtifacts([artifact('a9', 'owner_issue', 'd1:owner_issue:priya:STAB')]);
  assert.equal((await s.listArtifacts('sample', 'd1')).length, 3);
  assert.equal(await s.nextDeviationNumber('sample'), 'DEV-002');
  assert.equal(await s.nextDeviationNumber('main'), 'DEV-001');
});

test('artifact claims go in order, respect leases and are not handed out twice', async () => {
  const s = await seeded();
  await s.createDeviation(deviation());
  const now = '2026-12-14T09:00:00Z';
  const lease = '2026-12-14T09:01:00Z';
  const c1 = await s.claimNextArtifact('sample', 'd1', now, lease);
  assert.equal(c1?.id, 'a1');
  const c2 = await s.claimNextArtifact('sample', 'd1', now, lease);
  assert.equal(c2?.id, 'a2', 'a1 is leased, the next one is handed out');
  await s.finishArtifact('sample', 'a2', { status: 'created', externalKey: 'LABSD-1', url: 'https://x/LABSD-1' }, now);
  const c3 = await s.claimNextArtifact('sample', 'd1', now, lease);
  assert.equal(c3?.id, 'a3');
  assert.equal(await s.claimNextArtifact('sample', 'd1', now, lease), null, 'all leased or done');
  const later = await s.claimNextArtifact('sample', 'd1', '2026-12-14T09:02:00Z', '2026-12-14T09:03:00Z');
  assert.equal(later?.id, 'a1', 'an expired lease is handed out again');
  assert.equal(later?.attempts, 2);
});

test('dispositions are version-checked', async () => {
  const s = await seeded();
  await s.createDeviation(deviation());
  const patch = { disposition: 'retest' as const, justification: '', decidedBy: 'acc', decidedAt: '2026-12-14T10:00:00Z' };
  assert.ok(await s.updateDeviationRun('sample', 'd1', 'a', patch, 1));
  assert.equal(await s.updateDeviationRun('sample', 'd1', 'a', patch, 1), null);
});

test('reset deletes one lab only; reminders are idempotent', async () => {
  const s = await seeded();
  assert.equal(await s.insertReminderIfAbsent({ labId: 'sample', instrumentId: 'PLATE-1', dueKind: 'calibration', dueDate: '2026-12-26', artifactId: null }), true);
  assert.equal(await s.insertReminderIfAbsent({ labId: 'sample', instrumentId: 'PLATE-1', dueKind: 'calibration', dueDate: '2026-12-26', artifactId: null }), false);
  const counts = await s.deleteLab('sample');
  assert.equal(counts.instruments, 2);
  assert.equal(counts.bookings, 3);
  assert.equal(counts.reminders, 1);
  assert.equal((await s.listInstruments('main')).length, 1);
  assert.equal(await s.getLab('sample'), null);
});
