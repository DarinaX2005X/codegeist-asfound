import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../../src/domain/result';
import { cancelBooking, createBooking, bookingsRange } from '../../src/services/booking/bookings';
import { resolveLocal, labDate } from '../../src/services/lab/tz';
import type { Deviation } from '../../src/domain/types';
import { booking, ctx, NOW, seeded } from './fixtures';

const base = { instrumentId: 'HPLC-1', projectKey: 'STAB', ownerId: 'priya', samples: ['S-1'], notes: '' };
const at = (day: string, hhmm: string) => `${day}T${hhmm}:00-05:00`; // December: New York is UTC-5

async function refusal(p: Promise<unknown>): Promise<AppError> {
  try { await p; } catch (e) { assert.ok(e instanceof AppError, String(e)); return e; }
  assert.fail('expected a refusal');
}

test('a free slot is booked and carries its owner, project and instants', async () => {
  const store = await seeded();
  const r = await createBooking(store, 'sample', { ...base, start: at('2026-12-15', '09:00'), end: at('2026-12-15', '11:00') }, ctx);
  assert.equal(r.deduplicated, false);
  assert.equal(r.booking.start, '2026-12-15T14:00:00.000Z');
  assert.equal(r.booking.status, 'booked');
  assert.equal((await store.bookingsInRange('sample', '2026-12-15T00:00:00Z', '2026-12-16T00:00:00Z')).length, 1);
});

test('locked: the reason names the deviation number and the lock reason', async () => {
  const store = await seeded();
  const dev = { id: 'dev-1', labId: 'sample', number: 'DEV-002', instrumentId: 'HPLC-3', triggerEventId: 't', assessmentId: 'a', status: 'open', openedBy: null, openedAt: NOW.toISOString(), closedAt: null, closedBy: null, runs: [], artifacts: [], rowVersion: 1 } as Deviation;
  await store.createDeviation(dev);
  const e = await refusal(createBooking(store, 'sample', { ...base, instrumentId: 'HPLC-3', start: at('2026-12-16', '09:00'), end: at('2026-12-16', '10:00') }, ctx));
  assert.equal(e.code, 'locked');
  assert.match(e.message, /DEV-002/);
  assert.match(e.message, /Column oven/);
  assert.equal((e.details as { deviationNumber: string }).deviationNumber, 'DEV-002');
});

test('overdue: says since which date; a calibration that runs out before the run is refused with its date', async () => {
  const store = await seeded();
  const e = await refusal(createBooking(store, 'sample', { ...base, instrumentId: 'BAL-2', start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx));
  assert.equal(e.code, 'overdue');
  assert.match(e.message, /overdue.*since 2 Dec 2026/);

  await store.updateInstrumentDue('sample', 'HPLC-2', '2026-12-20', 1);
  await createBooking(store, 'sample', { ...base, instrumentId: 'HPLC-2', start: at('2026-12-20', '23:00'), end: at('2026-12-20', '23:30') }, ctx); // still the 20th in New York (04:00Z on the 21st)
  const late = await refusal(createBooking(store, 'sample', { ...base, instrumentId: 'HPLC-2', start: at('2026-12-21', '00:30'), end: at('2026-12-21', '01:00') }, ctx));
  assert.equal(late.code, 'overdue');
  assert.match(late.message, /runs out on 20 Dec 2026/);
});

test('out of service names its reason', async () => {
  const store = await seeded();
  const e = await refusal(createBooking(store, 'sample', { ...base, instrumentId: 'CENT-1', start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx));
  assert.equal(e.code, 'out_of_service');
  assert.match(e.message, /Rotor sent for repair/);
});

test('overlap names the owner and the time, offers the next free slot and an alternative instrument', async () => {
  const store = await seeded();
  await store.insertBookings([booking('b1', '2026-12-15T14:00:00Z', '2026-12-15T16:00:00Z', { ownerId: 'daniel', createdByAccountId: 'other' })]);
  const e = await refusal(createBooking(store, 'sample', { ...base, start: at('2026-12-15', '10:00'), end: at('2026-12-15', '12:00') }, ctx));
  assert.equal(e.code, 'overlap');
  assert.match(e.message, /Daniel Okoye from 09:00 to 11:00 on 15 Dec 2026/);
  const d = e.details as { conflict: { bookingId: string; owner: string }; nextFree: { start: string }; alternatives: { id: string }[] };
  assert.equal(d.conflict.bookingId, 'b1');
  assert.equal(d.conflict.owner, 'Daniel Okoye');
  assert.equal(d.nextFree.start, '2026-12-15T16:00:00.000Z');
  assert.deepEqual(d.alternatives.map((a) => a.id), ['HPLC-2']);
  // touching bookings do not overlap
  const ok = await createBooking(store, 'sample', { ...base, start: at('2026-12-15', '11:00'), end: at('2026-12-15', '12:00') }, ctx);
  assert.equal(ok.deduplicated, false);
});

test('a cancelled booking frees its slot', async () => {
  const store = await seeded();
  const first = await createBooking(store, 'sample', { ...base, start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx);
  await cancelBooking(store, 'sample', { id: first.booking.id, expectedVersion: 1 }, { accountId: 'acc-1', now: NOW });
  const again = await createBooking(store, 'sample', { ...base, ownerId: 'daniel', start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx);
  assert.equal(again.deduplicated, false);
});

test('invalid times are refused before anything else', async () => {
  const store = await seeded();
  const cases: [unknown, unknown, RegExp][] = [
    [at('2026-12-15', '10:00'), at('2026-12-15', '09:00'), /end after it starts/],
    [at('2026-12-15', '10:00'), at('2026-12-15', '10:02'), /at least 5 minutes/],
    [at('2026-12-15', '10:00'), at('2027-01-15', '10:00'), /at most 14 days/],
    ['not a time', at('2026-12-15', '10:00'), /not a valid start/],
    [undefined, at('2026-12-15', '10:00'), /start time/],
    ['2024-01-01T09:00:00Z', '2024-01-01T10:00:00Z', /more than a year in the past/],
    ['2031-01-01T09:00:00Z', '2031-01-01T10:00:00Z', /more than two years ahead/],
    ['2026-02-31T09:00', '2026-02-31T10:00', /not a valid start/],
  ];
  for (const [start, end, re] of cases) {
    const e = await refusal(createBooking(store, 'sample', { ...base, start, end }, ctx));
    assert.equal(e.code, 'invalid_time', String(start));
    assert.match(e.message, re);
  }
  assert.equal((await store.bookingsInRange('sample', '2020-01-01T00:00:00Z', '2032-01-01T00:00:00Z')).length, 0);
});

test('double click makes one booking, also when both clicks arrive together', async () => {
  const store = await seeded();
  const input = { ...base, start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') };
  const [a, b] = await Promise.all([createBooking(store, 'sample', input, ctx), createBooking(store, 'sample', input, ctx)]);
  const third = await createBooking(store, 'sample', input, ctx);
  assert.equal(a.booking.id, b.booking.id);
  assert.equal(third.booking.id, a.booking.id);
  assert.deepEqual([a.deduplicated, b.deduplicated].sort(), [false, true]);
  assert.equal((await store.bookingsInRange('sample', '2026-12-15T00:00:00Z', '2026-12-16T00:00:00Z')).length, 1);
  // another person asking for the same minutes is a real conflict, not a double click
  const e = await refusal(createBooking(store, 'sample', { ...input, ownerId: 'daniel' }, ctx));
  assert.equal(e.code, 'overlap');
});

test('time zones: wall-clock input and offsets agree, DST gap is refused, DST overlap takes the first occurrence', async () => {
  const store = await seeded();
  // 2026-03-08 02:30 does not exist in New York
  const gap = await refusal(createBooking(store, 'sample', { ...base, start: '2026-03-08T02:30', end: '2026-03-08T03:30' }, { ...ctx, now: new Date('2026-03-01T12:00:00Z') }));
  assert.equal(gap.code, 'invalid_time');
  assert.match(gap.message, /does not exist/);
  // 01:30 to 03:30 local spans the change: one real hour
  const spring = await createBooking(store, 'sample', { ...base, start: '2026-03-08T01:30', end: '2026-03-08T03:30' }, { ...ctx, now: new Date('2026-03-01T12:00:00Z') });
  assert.equal(Date.parse(spring.booking.end) - Date.parse(spring.booking.start), 3600e3);
  assert.equal(spring.booking.start, '2026-03-08T06:30:00.000Z'); // still EST
  assert.equal(spring.booking.end, '2026-03-08T07:30:00.000Z'); // EDT
  // 2026-11-01 01:30 happens twice: the first one (EDT, 05:30Z)
  assert.deepEqual(resolveLocal('2026-11-01T01:30', 'America/New_York'), { kind: 'ok', ms: Date.parse('2026-11-01T05:30:00Z') });
  // the same instant given with an offset and as local time
  const a = await createBooking(store, 'sample', { ...base, instrumentId: 'HPLC-2', start: '2026-12-15T09:00', end: '2026-12-15T10:00' }, ctx);
  assert.equal(a.booking.start, '2026-12-15T14:00:00.000Z');
  assert.equal(labDate(Date.parse('2026-12-15T04:30:00Z'), 'America/New_York'), '2026-12-14');
  assert.equal(labDate(Date.parse('2026-12-15T04:30:00Z'), 'Asia/Almaty'), '2026-12-15');
});

test('the method prefills set points the form left empty; unknown parameters are refused', async () => {
  const store = await seeded();
  await store.insertMethods([{ id: 'M-1', labId: 'sample', name: 'Assay', rowVersion: 1, requirements: [{ parameterKey: 'column_oven_temp', instrumentIds: null, setPoint: 40, tolerance: 1 }] }]);
  const r = await createBooking(store, 'sample', { ...base, methodId: 'M-1', start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx);
  assert.deepEqual(r.booking.setPoints, { column_oven_temp: 40 });
  const e = await refusal(createBooking(store, 'sample', { ...base, setPoints: { nope: 1 }, start: at('2026-12-16', '09:00'), end: at('2026-12-16', '10:00') }, ctx));
  assert.equal(e.code, 'invalid_input');
  const m = await refusal(createBooking(store, 'sample', { ...base, methodId: 'M-X', start: at('2026-12-16', '09:00'), end: at('2026-12-16', '10:00') }, ctx));
  assert.equal(m.field, 'methodId');
});

test('cancel: stale version, runs that already happened, and cancelling twice', async () => {
  const store = await seeded();
  const r = await createBooking(store, 'sample', { ...base, start: at('2026-12-15', '09:00'), end: at('2026-12-15', '10:00') }, ctx);
  const stale = await refusal(cancelBooking(store, 'sample', { id: r.booking.id, expectedVersion: 7 }, { accountId: 'acc-1', now: NOW }));
  assert.equal(stale.code, 'stale');
  const stranger = await refusal(cancelBooking(store, 'sample', { id: r.booking.id, expectedVersion: 1 }, { accountId: 'someone-else', now: NOW }));
  assert.equal(stranger.code, 'forbidden');
  const done = await cancelBooking(store, 'sample', { id: r.booking.id, expectedVersion: 1 }, { accountId: 'acc-1', now: NOW });
  assert.equal(done.status, 'cancelled');
  assert.equal((await cancelBooking(store, 'sample', { id: r.booking.id, expectedVersion: 1 }, { accountId: 'acc-1', now: NOW })).status, 'cancelled');
  await store.insertBookings([booking('past', '2026-12-10T14:00:00Z', '2026-12-10T16:00:00Z')]);
  const past = await refusal(cancelBooking(store, 'sample', { id: 'past', expectedVersion: 1 }, { accountId: 'acc-1', now: NOW }));
  assert.match(past.message, /already happened/);
});

test('range: a booking that has ended reads as completed; the window is bounded', async () => {
  const store = await seeded();
  await store.insertBookings([booking('past', '2026-12-10T14:00:00Z', '2026-12-10T16:00:00Z'), booking('next', '2026-12-15T14:00:00Z', '2026-12-15T16:00:00Z')]);
  const r = await bookingsRange(store, 'sample', { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z' }, NOW);
  assert.deepEqual(r.bookings.map((b) => [b.id, b.status]), [['past', 'completed'], ['next', 'booked']]);
  assert.equal(r.instruments.find((i) => i.id === 'BAL-2')!.bookable, false);
  assert.equal(r.instruments.find((i) => i.id === 'HPLC-1')!.bookable, true);
  const e = await refusal(bookingsRange(store, 'sample', { from: '2026-01-01T00:00:00Z', to: '2026-12-31T00:00:00Z' }, NOW));
  assert.equal(e.code, 'invalid_time');
});
