// Reference chain (02.1.4) on SAMPLE-LAB section 11: W-010 → BAL-1 → pipettes → runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessImpact } from '../../src/domain/impact';
import { traceChain, type ChainResult } from '../../src/domain/chain';
import { recordEvidence } from '../../src/services/evidence/record';
import { BAL1, NOW, PIP10, PIP1000, PIP200, W010, at, s5Bookings, s5Evidence, s5Methods, s5Store, w010Trigger } from './fixtures';

const instruments = [W010, BAL1, PIP1000, PIP200, PIP10];
function chainFor(err: number, extraEvidence: ReturnType<typeof s5Evidence> = [], maxDepth?: number): ChainResult {
  const trigger = w010Trigger(err);
  const evidence = [...s5Evidence(), ...extraEvidence];
  const root = assessImpact({ instrument: W010, trigger, evidence: evidence.filter((e) => e.instrumentId === 'W-010'), bookings: [], methods: s5Methods, assessedAt: NOW });
  return traceChain({ root: { instrument: W010, trigger, assessment: root }, instruments, evidence, bookings: s5Bookings(), methods: s5Methods, assessedAt: NOW, maxDepth });
}
const level = (c: ChainResult, id: string) => c.levels.find((l) => l.instrumentId === id)!;
const counts = (c: ChainResult, id: string) => {
  const a = level(c, id).assessment;
  return a ? `${a.runs.length}/${a.summary.affected}/${a.summary.cleared}` : 'none';
};

test('base case +0.18 mg: 39 runs, 11 affected, 28 cleared; W-010, BAL-1, PIP-200 locked', () => {
  const c = chainFor(0.18);
  const root = level(c, 'W-010');
  assert.equal(root.window?.start, at(-37, '11:00'), 'W-010 window starts at the intercomparison');
  assert.equal(root.window?.end, at(-2, '14:00'), 'adjusted at the provider: ends at the as-found');

  const bal = level(c, 'BAL-1');
  assert.equal(bal.status, 'window_open');
  assert.equal(bal.depth, 1);
  assert.equal(bal.window?.start, at(-37, '07:50'), 'the last 10 g check before the weight\'s window stays valid');
  assert.equal(bal.bound[0].value, 0.38, 'L + |e_ref| = 0.20 + 0.18');
  assert.equal(counts(c, 'BAL-1'), '14/5/9');
  const balAffected = bal.assessment!.runs.filter((r) => r.verdict === 'affected').map((r) => r.bookingId).sort();
  assert.deepEqual(balAffected, ['BW10', 'BW11', 'BW12', 'BW13', 'BW14']);
  assert.ok(bal.assessment!.runs.filter((r) => r.bookingId <= 'BW05').every((r) => r.reasons[0].code === 'not_used_by_method'), '25 mg weighings are outside the 10 g range');

  assert.equal(level(c, 'PIP-1000').status, 'cleared_by_margin');
  const q1000 = level(c, 'PIP-1000').questioned[0];
  assert.equal(q1000.reevaluated, 0.348, '0.31 % + 0.038 %');

  const p200 = level(c, 'PIP-200');
  assert.equal(p200.status, 'window_open');
  assert.equal(p200.depth, 2);
  assert.equal(p200.questioned.find((q) => !q.valid)?.reevaluated, 0.64, '0.45 % + 0.19 %');
  assert.equal(p200.window?.start, at(-62, '10:00'));
  assert.equal(counts(c, 'PIP-200'), '20/6/14');

  const p10 = level(c, 'PIP-10');
  assert.equal(p10.status, 'closed_by_later_evidence', 'the independent service at T-12 closes the window');
  assert.equal(p10.questioned[0].reevaluated, 4.7);
  assert.equal(p10.closingEvidence?.id, 'EV-P10-S-12');
  assert.equal(counts(c, 'PIP-10'), '5/0/5');
  assert.ok(p10.assessment!.runs.every((r) => r.reasons.every((x) => x.code === 'set_point_proven_good')));
  assert.equal(p10.lock, false);

  assert.deepEqual(c.totals, { examined: 39, affected: 11, cleared: 28, locked: ['W-010', 'BAL-1', 'PIP-200'] });
  assert.equal(c.truncated, false);
  assert.ok(c.levels.every((l) => l.note.length > 20), 'every level carries its reason');
});

test('sensitivity +0.09 mg: the chain stops one level earlier (5 affected, 14 cleared, 19 examined)', () => {
  const c = chainFor(0.09);
  assert.equal(level(c, 'BAL-1').bound[0].value, 0.29);
  assert.equal(counts(c, 'BAL-1'), '14/5/9');
  assert.equal(level(c, 'PIP-200').status, 'cleared_by_margin', '0.45 % + 0.145 % = 0.595 % stays inside ±0.6 %');
  assert.equal(level(c, 'PIP-10').status, 'closed_by_later_evidence');
  assert.deepEqual([c.totals.examined, c.totals.affected, c.totals.cleared], [19, 5, 14]);
});

test('cycle: W-010 was also checked on BAL-1 inside BAL-1\'s window; it is not assessed twice', () => {
  // After it came back from the provider, the weight was checked on the balance it had questioned (A calibrated B, B checked A).
  const back = { ...s5Evidence()[1], id: 'EV-W010-ONBAL', measuredAt: at(-1, '12:00'), checkCode: 'WT-ONBAL', usedReferenceIds: ['BAL-1'] };
  const c = chainFor(0.18, [back]);
  const again = c.levels.find((l) => l.instrumentId === 'W-010' && l.depth > 0);
  assert.equal(again?.status, 'already_in_chain');
  assert.equal(again?.questionedBy, 'BAL-1');
  assert.deepEqual([c.totals.examined, c.totals.affected], [39, 11], 'nothing is counted twice');
});

test('depth limit: with maxDepth 1 the pipettes are named but not assessed', () => {
  const c = chainFor(0.18, [], 1);
  assert.equal(c.truncated, true);
  const beyond = c.levels.filter((l) => l.status === 'beyond_depth_limit').map((l) => l.instrumentId).sort();
  assert.deepEqual(beyond, ['PIP-10', 'PIP-1000', 'PIP-200']);
  assert.match(c.levels.find((l) => l.status === 'beyond_depth_limit')!.note, /by hand/);
  assert.equal(c.totals.examined, 14);
});

test('a failure without numbers: every questioned record is rejected (bound unknown)', () => {
  const t = { ...w010Trigger(0.18), outcome: 'fail' as const, results: [] };
  const root = assessImpact({ instrument: W010, trigger: t, evidence: s5Evidence().filter((e) => e.instrumentId === 'W-010'), bookings: [], methods: s5Methods, assessedAt: NOW });
  const c = traceChain({ root: { instrument: W010, trigger: t, assessment: root }, instruments, evidence: s5Evidence(), bookings: s5Bookings(), methods: s5Methods, assessedAt: NOW });
  const bal = level(c, 'BAL-1');
  assert.equal(bal.status, 'window_open');
  assert.ok(bal.questioned.every((q) => !q.valid && q.reevaluated === null));
  assert.ok(bal.assessment!.runs.filter((r) => r.verdict === 'affected').length >= 5);
});

test('evidence.record of the W-010 certificate stores the chain with the assessment', async () => {
  const s = await s5Store();
  const t = w010Trigger(0.18);
  const r = await recordEvidence(s, 'sample', { instrumentId: 'W-010', kind: 'calibration', measuredAt: t.measuredAt, covers: t.covers, results: t.results, usedReferenceIds: ['PROV-MASS-1'] }, 'acc-1', NOW);
  assert.ok(r.assessment?.chain);
  assert.deepEqual([r.assessment!.chain!.totals.examined, r.assessment!.chain!.totals.affected, r.assessment!.chain!.totals.cleared], [39, 11, 28]);
  const stored = await s.getAssessment('sample', r.assessment!.id);
  assert.equal((stored as typeof r.assessment)?.chain?.levels.length, r.assessment!.chain!.levels.length);
});

test('sample generator chain scenario gives SAMPLE-LAB 11.3 through the real services', async () => {
  const { loadSampleLab, buildSampleLab } = await import('../../src/sample');
  const { MemoryStore } = await import('../../src/store');
  const s = new MemoryStore();
  const now = new Date('2026-12-14T14:20:00Z'); // T 09:20 in New York
  await loadSampleLab(s, now, { scenario: 'chain' });
  const data = buildSampleLab(now, 'chain');
  const pending = await s.getEvidence('sample', data.guide.chain!.pendingEventId);
  assert.ok(pending);
  const r = await recordEvidence(s, 'sample', {
    instrumentId: 'W-010', kind: 'calibration', measuredAt: pending!.measuredAt, covers: [{ parameterKey: 'mass_10g', points: [10] }],
    results: [{ parameterKey: 'mass_10g', point: 10, asFoundError: 0.18, asLeftError: 0.01 }], usedReferenceIds: ['PROV-MASS-1'],
  }, 'acc', now.toISOString());
  const c = r.assessment!.chain!;
  const by = Object.fromEntries(c.levels.map((l) => [l.instrumentId, `${l.status}:${l.assessment?.runs.length ?? 0}/${l.assessment?.summary.affected ?? 0}`]));
  assert.deepEqual(by, { 'W-010': 'root:0/0', 'BAL-1': 'window_open:14/5', 'PIP-1000': 'cleared_by_margin:0/0', 'PIP-200': 'window_open:20/6', 'PIP-10': 'closed_by_later_evidence:5/0' });
  assert.deepEqual([c.totals.examined, c.totals.affected, c.totals.cleared], [39, 11, 28]);
});
