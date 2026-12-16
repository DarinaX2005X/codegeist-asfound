// evidence.record and the impact reads (02.1.1): numbers decide, passing results store no assessment, failing ones store an
// immutable assessment with its hash, and the hard cases of the task.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordEvidence, impactView, impactInputs } from '../../src/services/evidence/record';
import { recompute } from '../../src/services/deviation/open';
import { AppError } from '../../src/domain/result';
import { NOW, at, fullBooking, hplc3Store, visitPayload } from './fixtures';
import * as hplc3 from '../domain/fixtures/hplc3';

const rejects = async (p: Promise<unknown>, code: string, field?: string) => {
  try { await p; } catch (e) {
    assert.ok(e instanceof AppError, `expected AppError, got ${e}`);
    assert.equal(e.code, code, e.message);
    if (field) assert.equal(e.field, field);
    return e;
  }
  assert.fail(`expected ${code}`);
};

test('a passing result is saved as evidence with no assessment and a sentence that says why', async () => {
  const s = await hplc3Store();
  const r = await recordEvidence(s, 'sample', visitPayload(0.9), 'acc', NOW);
  assert.equal(r.assessment, null);
  assert.equal(r.event.outcome, 'pass');
  assert.match(r.message!.replace(/\u2009/g,' '), /reads \+0\.9 °C at 40 °C, inside ±1\.0 °C\. Recorded as passing evidence\./);
});

test('a failing result stores an assessment: 14 runs, 9 affected, 5 cleared, with its input hash', async () => {
  const s = await hplc3Store();
  const r = await recordEvidence(s, 'sample', visitPayload(1.4), 'acc', NOW);
  assert.equal(r.event.outcome, 'fail');
  assert.equal(r.assessment!.runs.length, 14);
  assert.deepEqual([r.assessment!.summary.affected, r.assessment!.summary.cleared], [9, 5]);
  assert.match(r.assessment!.inputHash, /^[0-9a-f]{8}$/);
  assert.deepEqual(r.assessment!.upcomingBookingIds, ['F01']);
  assert.equal(r.assessment!.chain, null);
  const stored = await s.latestAssessmentForTrigger('sample', r.event.id);
  assert.equal(stored?.id, r.assessment!.id);
});

test('numbers decide: a "fail" mark does not override values inside the limit', async () => {
  const s = await hplc3Store();
  const r = await recordEvidence(s, 'sample', { ...visitPayload(0.9), outcome: 'fail' }, 'acc', NOW);
  assert.equal(r.event.outcome, 'pass');
  assert.equal(r.assessment, null);
});

test('a check with no numbers needs a pass/fail mark; failed, every run in its window is affected', async () => {
  const s = await hplc3Store();
  const base = { instrumentId: 'HPLC-3', kind: 'check', checkCode: 'OVEN-WK', measuredAt: at(-3, '11:30'), results: [] };
  await rejects(recordEvidence(s, 'sample', base, 'acc', NOW), 'invalid_input', 'outcome');
  const r = await recordEvidence(s, 'sample', { ...base, outcome: 'fail' }, 'acc', NOW);
  assert.deepEqual(r.event.covers, [{ parameterKey: 'column_oven_temp', points: [40] }], 'coverage from the check definition');
  const a = r.assessment!;
  assert.equal(a.failures[0].failingPoints[0].error, null);
  assert.equal(a.windowEnd, NOW, 'not adjusted: open until the assessment');
  assert.ok(a.runs.length > 0 && a.runs.every((x) => x.verdict === 'affected' && x.reasons[0].code === 'failure_without_values'));
});

test('a parameter or point the instrument does not have is refused at its field', async () => {
  const s = await hplc3Store();
  const e1 = await rejects(recordEvidence(s, 'sample', { ...visitPayload(), results: [{ parameterKey: 'detector_noise', point: null, asFoundError: 2 }], covers: undefined }, 'acc', NOW), 'invalid_input', 'results.detector_noise.null');
  assert.match(e1.message, /HPLC-3 has no calibrated parameter "detector_noise"\. Its parameters: Column oven temperature \(column_oven_temp\)/);
  const e2 = await rejects(recordEvidence(s, 'sample', { ...visitPayload(), results: [{ parameterKey: 'column_oven_temp', point: 45, asFoundError: 2 }] }, 'acc', NOW), 'invalid_input', 'results.column_oven_temp.45');
  assert.match(e2.message.replace(/\u2009/g,' '), /45 °C is not a calibrated point of column oven temperature \(25, 40, 60 °C\)/);
  await rejects(recordEvidence(s, 'sample', { ...visitPayload(), checkCode: 'NOPE' }, 'acc', NOW), 'invalid_input', 'checkCode');
  await rejects(recordEvidence(s, 'sample', { ...visitPayload(), results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: '1.4' }] }, 'acc', NOW), 'invalid_input', 'results.column_oven_temp.40');
  await rejects(recordEvidence(s, 'sample', { ...visitPayload(), measuredAt: at(3, '10:00') }, 'acc', NOW), 'invalid_time', 'measuredAt');
  assert.equal((await s.listEvidence('sample', 'HPLC-3')).length, hplc3.evidence.length, 'nothing written');
});

test('two results recorded at once for the same visit give one event and one assessment', async () => {
  const s = await hplc3Store();
  const [a, b] = await Promise.all([recordEvidence(s, 'sample', visitPayload(1.4), 'acc', NOW), recordEvidence(s, 'sample', visitPayload(1.4), 'acc', NOW)]);
  assert.equal(a.event.id, b.event.id);
  assert.equal(a.assessment!.id, b.assessment!.id);
  assert.equal((await s.listEvidence('sample', 'HPLC-3')).filter((e) => e.id === a.event.id).length, 1);
  const again = await recordEvidence(s, 'sample', visitPayload(1.4), 'acc', NOW);
  assert.equal(again.duplicate, true);
  const e = await rejects(recordEvidence(s, 'sample', visitPayload(2.2), 'acc', NOW), 'stale');
  assert.match(e.message, /already recorded with other values/);
});

test('a failure measured before later good evidence: the window ends at that evidence, not now', async () => {
  const s = await hplc3Store();
  await s.insertBookings([fullBooking({ ...hplc3.bookings[3], id: 'X18', start: at(-18, '09:00'), end: at(-18, '12:00') })]);
  // OVEN-WK at T-20 failed (+1.3 °C, not adjusted), entered late; the checks of T-16 and T-9 passed.
  const r = await recordEvidence(s, 'sample', { instrumentId: 'HPLC-3', kind: 'check', checkCode: 'OVEN-WK', measuredAt: at(-20, '11:30'), results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: 1.3 }] }, 'acc', NOW);
  const a = r.assessment!;
  assert.equal(a.failures[0].failingPoints[0].start, at(-23, '11:30'));
  assert.equal(a.windowEnd, at(-16, '11:30'), 'the passing check of T-16 shows 40 °C good again');
  assert.deepEqual(a.runs.map((x) => x.bookingId), ['X18']);
  assert.equal(a.runs[0].verdict, 'affected');
  assert.deepEqual(a.upcomingBookingIds, ['F01'], 'upcoming is still counted from now');
});

test('stale: a backdated run in the window makes the assessment out of date; a future booking does not; recompute adds it', async () => {
  const s = await hplc3Store();
  const r = await recordEvidence(s, 'sample', visitPayload(1.4), 'acc', NOW);
  await s.insertBookings([fullBooking({ ...hplc3.bookings[3], id: 'F02', start: at(3, '09:00'), end: at(3, '11:00'), status: 'booked' })]);
  assert.equal((await impactView(s, 'sample', r.event.id)).stale, false, 'a new future booking changes nothing');
  await s.insertBookings([fullBooking({ ...hplc3.bookings[3], id: 'R16', start: at(-3, '16:00'), end: at(-3, '18:00'), source: 'csv' })]);
  const v = await impactView(s, 'sample', r.event.id);
  assert.equal(v.stale, true);
  const re = await recompute(s, 'sample', r.event.id, NOW);
  assert.equal(re.assessment.runs.length, 15);
  assert.equal((await impactView(s, 'sample', r.event.id)).stale, false);
  assert.ok(v.bookings.length >= 15 && v.people.length > 0 && v.deviation === null);
});

test('impact.inputs gives the browser everything the engine needs, including history and future bookings', async () => {
  const s = await hplc3Store();
  const i = await impactInputs(s, 'sample', { instrumentId: 'HPLC-3', measuredAt: at(-1, '10:00') }, NOW);
  assert.equal(i.instrument.id, 'HPLC-3');
  assert.ok(i.bookings.some((b) => b.id === 'F01') && i.bookings.some((b) => b.id === 'H-40'));
  assert.ok(!i.bookings.some((b) => b.id === 'R00'), 'cancelled runs are not runs');
  assert.equal(i.methods.length, 5);
  await rejects(impactInputs(s, 'sample', { instrumentId: 'NOPE' }, NOW), 'not_found');
});
