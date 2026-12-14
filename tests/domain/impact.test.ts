// Impact engine on the SAMPLE-LAB section 7 scenario (fixture in ./fixtures/hplc3.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessImpact, ImpactInputError, pointsForSetPoint, type EvidenceEvent } from '../../src/domain/impact';
import { at, bookings, evidence, input, methods, visit } from './fixtures/hplc3';

const ids = (a: ReturnType<typeof assessImpact>, v: 'affected' | 'cleared') => a.runs.filter((r) => r.verdict === v).map((r) => r.bookingId);

test('window: last OVEN-WK at T-9 11:30 to the measurement T-1 10:00; SST never starts it', () => {
  const a = assessImpact(input());
  assert.equal(a.failures.length, 1);
  const f = a.failures[0];
  assert.equal(f.windowStart, at(-9, '11:30'));
  assert.equal(f.failingPoints[0].startCheckCode, 'OVEN-WK');
  assert.equal(f.windowEnd, at(-1, '10:00'));
  assert.equal(f.adjusted, true);
  assert.ok(f.ignoredEvidence.some((e) => e.checkCode === 'SST'), 'the report can say why SST was not accepted');
});

test('main scenario: 14 runs, 9 affected, 5 cleared, with SAMPLE-LAB reasons', () => {
  const a = assessImpact(input());
  assert.deepEqual(a.runs.map((r) => r.bookingId), ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12', 'R13', 'R14']);
  assert.deepEqual(ids(a, 'affected'), ['R01', 'R04', 'R06', 'R08', 'R09', 'R11', 'R12', 'R13', 'R14']);
  assert.deepEqual(ids(a, 'cleared'), ['R02', 'R03', 'R05', 'R07', 'R10']);
  const r = Object.fromEntries(a.runs.map((x) => [x.bookingId, x.reasons[0]]));
  assert.deepEqual([r.R01.code, r.R01.error, r.R01.tolerance, r.R01.setPoint], ['exceeds_tolerance', 1.4, 1.0, 40]);
  assert.deepEqual([r.R02.code, r.R02.error, r.R02.pointFailed], ['within_tolerance', 0.2, false]);
  assert.deepEqual([r.R03.code, r.R03.error, r.R03.pointFailed], ['within_tolerance', 1.4, true]);
  assert.equal(r.R05.code, 'not_used_by_method');
  assert.deepEqual([r.R07.code, r.R07.error], ['within_tolerance', 0.4]);
  assert.deepEqual([r.R13.code, r.R13.setPoint, r.R13.pointsUsed, r.R13.error], ['exceeds_tolerance', null, [25, 40, 60], 1.4]);
  assert.deepEqual(a.summary.owners, ['daniel', 'lukas', 'priya']);
  assert.deepEqual(a.byOwnerProject.filter((g) => g.affected.length).map((g) => `${g.ownerId}/${g.projectKey}:${g.affected.length}`), ['daniel/REL:3', 'lukas/TT:2', 'priya/STAB:4']);
  assert.deepEqual(a.upcomingBookingIds, ['F01']);
  assert.ok(!a.runs.some((x) => x.bookingId === 'R00'), 'cancelled booking is not a run');
});

test('sensitivity: 0.9 is not a failure, 2.2 adds R03 and R10', () => {
  assert.throws(() => assessImpact(input({ trigger: visit(0.9) })), (e: unknown) => e instanceof ImpactInputError && e.code === 'trigger_not_failing');
  const a = assessImpact(input({ trigger: visit(2.2) }));
  assert.equal(a.summary.affected, 11);
  assert.ok(ids(a, 'affected').includes('R03') && ids(a, 'affected').includes('R10'));
  assert.notEqual(a.inputHash, assessImpact(input()).inputHash);
});

test('60 C failing too: OVEN-WK does not cover 60 C, so that point reaches back to the T-183 calibration', () => {
  const a = assessImpact(input({ trigger: visit(1.4, 1.2) }));
  const f = a.failures[0];
  assert.deepEqual(f.failingPoints.map((w) => [w.point, w.start]), [[40, at(-9, '11:30')], [60, at(-183, '10:00')]]);
  const v = Object.fromEntries(a.runs.map((x) => [x.bookingId, x]));
  assert.equal(v.R07.verdict, 'affected');
  assert.equal(v['H-40'].verdict, 'affected');
  assert.equal(v['H-30'].reasons[0].code, 'set_point_proven_good');
  assert.equal(ids(a, 'affected').filter((x) => x.startsWith('R')).length, 10);
});

test('error exactly at the tolerance is within it', () => {
  const a = assessImpact(input({ trigger: visit(2.0) }));
  assert.equal(a.runs.find((x) => x.bookingId === 'R03')!.reasons[0].code, 'within_tolerance');
});

test('a failed check that was not adjusted keeps the window open until the assessment (lock)', () => {
  const failedCheck: EvidenceEvent = {
    id: 'oven-fail', labId: 'sample', instrumentId: 'HPLC-3', kind: 'check', checkCode: 'OVEN-WK', measuredAt: at(-1, '10:00'), outcome: 'fail',
    covers: [{ parameterKey: 'column_oven_temp', points: [40] }], results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: 1.4 }],
  };
  const a = assessImpact(input({ trigger: failedCheck }));
  assert.equal(a.failures[0].adjusted, false);
  assert.equal(a.windowEnd, at(0, '09:00'));
  assert.equal(a.runs.find((x) => x.bookingId === 'R15')?.verdict, 'cleared');
  assert.equal(a.runs.find((x) => x.bookingId === 'R14')?.verdict, 'affected');
});

test('pass/fail check without numbers: every run in the window is affected', () => {
  const blind: EvidenceEvent = { id: 'sst-fail', labId: 'sample', instrumentId: 'HPLC-3', kind: 'check', checkCode: 'SST', measuredAt: at(-1, '10:00'), outcome: 'fail', covers: [{ parameterKey: 'flow_accuracy', points: null }], results: [] };
  const a = assessImpact(input({ trigger: blind }));
  assert.ok(a.runs.length > 0);
  assert.ok(a.runs.every((r) => r.verdict === 'affected' && r.reasons[0].code === 'failure_without_values'));
  assert.equal(a.failures[0].windowStart, at(-1, '07:00'));
});

test('set point rule: exact, between neighbours, outside the range, unknown', () => {
  assert.deepEqual(pointsForSetPoint([25, 40, 60], 40), [40]);
  assert.deepEqual(pointsForSetPoint([25, 40, 60], 30), [25, 40]);
  assert.deepEqual(pointsForSetPoint([25, 40, 60], 70), [60]);
  assert.deepEqual(pointsForSetPoint([25, 40, 60], null), [25, 40, 60]);
  const moved = bookings.map((b) => (b.id === 'R01' ? { ...b, setPoints: { ...b.setPoints, column_oven_temp: 30 } } : b));
  const a = assessImpact(input({ bookings: moved }));
  assert.deepEqual(a.runs.find((x) => x.bookingId === 'R01')!.reasons[0].pointsUsed, [25, 40]);
  assert.equal(a.runs.find((x) => x.bookingId === 'R01')!.verdict, 'affected');
});

test('no good evidence on record: every past run is in the window', () => {
  const a = assessImpact(input({ evidence: [] }));
  assert.equal(a.windowStart, null);
  assert.equal(a.runs[0].bookingId, 'H-40');
});

test('same input, same hash; a tolerance edit changes the hash and the verdict', () => {
  assert.equal(assessImpact(input()).inputHash, assessImpact(input()).inputHash);
  const edited = methods.map((m) => (m.id === 'M-RPA-117' ? { ...m, requirements: m.requirements.map((r) => (r.parameterKey === 'column_oven_temp' ? { ...r, tolerance: 1.5 } : r)) } : m));
  const a = assessImpact(input({ methods: edited }));
  assert.notEqual(a.inputHash, assessImpact(input()).inputHash);
  assert.equal(a.summary.affected, 0);
});

test('evidence order in the input does not change the result', () => {
  const shuffled = [...evidence].reverse();
  assert.equal(assessImpact(input({ evidence: shuffled })).inputHash, assessImpact(input()).inputHash);
});
