import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveHealth, lastGoodEvidence, HEALTH_ORDER } from '../../src/services/board/health';
import { boardList, instrumentDetail } from '../../src/services/board/board';
import type { EvidenceEvent } from '../../src/domain/types';
import { instrument, NOW, seeded } from '../booking/fixtures';

const ev = (id: string, measuredAt: string, over: Partial<EvidenceEvent> = {}): EvidenceEvent => ({
  id, labId: 'sample', instrumentId: 'HPLC-1', kind: 'calibration', measuredAt, recordedAt: measuredAt, recordedByAccountId: null, outcome: 'pass',
  covers: [{ parameterKey: 'column_oven_temp', points: null }],
  results: [25, 40, 60].map((point) => ({ parameterKey: 'column_oven_temp', point, asFoundError: 0.2, asLeftError: 0.1 })), ...over,
});

const h = (status: 'in_service' | 'locked' | 'out_of_service' | 'retired', calibrationDue: string, evidence?: EvidenceEvent[], lead = 14) =>
  deriveHealth({ instrument: { status, calibrationDue }, today: '2026-12-14', reminderLeadDays: lead, evidence }).health;

test('health order: locked > out of service > overdue > due soon > pending result > ok', () => {
  assert.deepEqual([...HEALTH_ORDER], ['locked', 'out_of_service', 'overdue', 'due_soon', 'pending_result', 'ok']);
  const pending = [ev('visit', '2026-12-13T15:00:00Z', { results: [] })];
  assert.equal(h('locked', '2026-12-01', pending), 'locked');
  assert.equal(h('out_of_service', '2026-12-01'), 'out_of_service');
  assert.equal(h('retired', '2027-12-01'), 'out_of_service');
  assert.equal(h('in_service', '2026-12-13', pending), 'overdue');
  assert.equal(h('in_service', '2026-12-20', pending), 'due_soon');
  assert.equal(h('in_service', '2027-03-01', pending), 'pending_result');
  assert.equal(h('in_service', '2027-03-01', [ev('c', '2026-12-01T15:00:00Z')]), 'ok');
});

test('due soon follows reminderLeadDays, and the due day itself is due soon, not overdue', () => {
  assert.equal(h('in_service', '2026-12-14'), 'due_soon');
  assert.equal(h('in_service', '2026-12-28'), 'due_soon');
  assert.equal(h('in_service', '2026-12-29'), 'ok');
  assert.equal(h('in_service', '2026-12-29', undefined, 15), 'due_soon');
  assert.equal(h('in_service', '2026-12-20', undefined, 3), 'ok');
});

test('a result that came after the visit ends the pending state', () => {
  const visit = ev('visit', '2026-12-13T15:00:00Z', { results: [] });
  assert.equal(h('in_service', '2027-03-01', [visit]), 'pending_result');
  assert.equal(h('in_service', '2027-03-01', [visit, ev('cert', '2026-12-14T09:00:00Z')]), 'ok');
});

test('last good evidence per parameter and point: a check at 40 does not vouch for 60', () => {
  const cal = ev('cal', '2026-06-01T15:00:00Z');
  const weekly = ev('wk', '2026-12-05T16:30:00Z', { kind: 'check', checkCode: 'OVEN-WK', covers: [{ parameterKey: 'column_oven_temp', points: [40] }], results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: 0.2 }] });
  const sst = ev('sst', '2026-12-12T16:00:00Z', { kind: 'check', checkCode: 'SST', covers: [{ parameterKey: 'flow', points: null }], results: [] });
  const [oven] = lastGoodEvidence(instrument('HPLC-1'), [cal, weekly, sst]);
  assert.equal(oven.evidenceId, 'wk');
  assert.equal(oven.coversAllPoints, false);
  assert.deepEqual(oven.points.map((p) => [p.point, p.evidenceId]), [[25, 'cal'], [40, 'wk'], [60, 'cal']]);
  const [none] = lastGoodEvidence(instrument('HPLC-1'), []);
  assert.equal(none.evidenceId, null);
});

test('board.list: sorted by health, deviation attached to the locked instrument, recent evidence trimmed', async () => {
  const store = await seeded();
  await store.insertEvidence([
    ev('old', '2026-01-10T15:00:00Z'), ev('mid', '2026-09-01T15:00:00Z'), ev('new', '2026-12-05T15:00:00Z'),
  ]);
  await store.createDeviation({ id: 'dev-1', labId: 'sample', number: 'DEV-002', instrumentId: 'HPLC-3', triggerEventId: 't', assessmentId: 'a', status: 'open', openedBy: null, openedAt: NOW.toISOString(), closedAt: null, closedBy: null, runs: [], artifacts: [], rowVersion: 1 });
  const b = await boardList(store, 'sample', NOW);
  assert.deepEqual(b.instruments.map((i) => [i.id, i.health]), [['HPLC-3', 'locked'], ['CENT-1', 'out_of_service'], ['BAL-2', 'overdue'], ['HPLC-1', 'ok'], ['HPLC-2', 'ok']]);
  assert.equal(b.instruments[0].openDeviation?.number, 'DEV-002');
  assert.equal(b.counts.ok, 2);
  assert.equal(b.today, '2026-12-14');
  const hplc1 = b.instruments.find((i) => i.id === 'HPLC-1')!;
  assert.deepEqual(hplc1.recentEvidence.map((e) => e.id), ['mid', 'new'], 'the last 56 days plus the newest older one');
  assert.equal(b.instruments.find((i) => i.id === 'BAL-2')!.daysToDue, -12);
});

test('instrument.get: evidence newest first, bookings around today, unknown id is not found', async () => {
  const store = await seeded();
  await store.insertEvidence([ev('a', '2026-06-01T15:00:00Z'), ev('b', '2026-12-05T15:00:00Z')]);
  const d = await instrumentDetail(store, 'sample', 'HPLC-1', NOW);
  assert.deepEqual(d.evidence.map((e) => e.id), ['b', 'a']);
  assert.equal(d.instrument.health, 'ok');
  await assert.rejects(instrumentDetail(store, 'sample', 'NOPE', NOW), (e: { code: string }) => e.code === 'not_found');
});
