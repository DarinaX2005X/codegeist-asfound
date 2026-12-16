// The sample lab through the real engine: SAMPLE-LAB numbers must come out of the data, for every weekday the lab can be loaded on.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { assessImpact } from '../../src/domain/impact';
import type { EvidenceEvent, ImpactInput } from '../../src/domain/impact';
import { MemoryStore } from '../../src/store';
import { buildSampleLab, loadSampleLab, loadSampleLabWithData, resetSampleLab, type SampleLabData } from '../../src/sample';
import { LabClock } from '../../src/sample/time';

const LOAD_DAYS = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i, 14, 0))); // Mon 14 Dec ... Sun 20 Dec, 09:00 New York
const ms = (s: string) => Date.parse(s);

function trigger(d: SampleLabData, oven40: number, oven60 = 0.4): EvidenceEvent {
  return {
    id: 'trigger', labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: d.guide.hplc3.visitAt, outcome: 'fail',
    covers: [{ parameterKey: 'column_oven_temp', points: null }],
    results: [
      { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
      { parameterKey: 'column_oven_temp', point: 40, asFoundError: oven40, asLeftError: 0.1 },
      { parameterKey: 'column_oven_temp', point: 60, asFoundError: oven60, asLeftError: 0.1 },
    ],
  };
}
function inputFor(d: SampleLabData, t: EvidenceEvent, instrumentId = 'HPLC-3', assessedAt?: string): ImpactInput {
  return {
    instrument: d.instruments.find((i) => i.id === instrumentId)!, trigger: t,
    evidence: d.evidence.filter((e) => e.instrumentId === instrumentId), bookings: d.bookings.filter((b) => b.instrumentId === instrumentId),
    methods: d.methods, assessedAt: assessedAt ?? new LabClock(d.today + 'T12:00:00Z', 'UTC').iso(new LabClock(d.today + 'T12:00:00Z', 'UTC').today, 9 * 60 + 20),
  };
}
const at = (d: SampleLabData, offset: number, hhmm: string) => new LabClock(`${d.today}T17:00:00Z`).at(offset, hhmm);
const owners = (a: ReturnType<typeof assessImpact>) => Object.fromEntries(a.byOwnerProject.filter((g) => g.affected.length).map((g) => [`${g.ownerId}/${g.projectKey}`, g.affected.length]));

describe('sample lab is deterministic', () => {
  test('two loads of the same day give the same lab, also into one store', async () => {
    const a = buildSampleLab(LOAD_DAYS[0]);
    const b = buildSampleLab(new Date(LOAD_DAYS[0].getTime() + 3 * 3600e3)); // same day, later time
    assert.deepEqual(a, b);
    const store = new MemoryStore();
    const c1 = await loadSampleLab(store, LOAD_DAYS[0]);
    const c2 = await loadSampleLab(store, LOAD_DAYS[0]);
    assert.deepEqual(c1, c2);
    assert.equal((await store.listInstruments('sample')).length, 14);
    const lab = await store.getLab('sample');
    assert.equal(lab?.isSample, true);
    assert.equal(lab?.timeZone, 'America/New_York');
  });

  test('size and shape look like a real lab', () => {
    const d = buildSampleLab(LOAD_DAYS[0]);
    assert.equal(d.instruments.length, 14);
    assert.equal(d.people.length, 7);
    assert.ok(d.bookings.length >= 230 && d.bookings.length <= 300, `bookings ${d.bookings.length}`);
    assert.equal(d.bookings.filter((b) => b.instrumentId === 'HPLC-3' && b.id.startsWith('HX')).length, 81);
    assert.equal(d.bookings.filter((b) => b.instrumentId === 'HPLC-3' && /^H\d\d$/.test(b.id)).length, 10);
    assert.equal(new Set(d.bookings.map((b) => b.id)).size, d.bookings.length, 'booking ids are unique');
    assert.equal(new Set(d.evidence.map((e) => e.id)).size, d.evidence.length, 'evidence ids are unique');
    assert.ok(!JSON.stringify(d).match(/lorem|ipsum|foo|bar baz/i));
    for (const i of d.instruments) assert.ok(d.evidence.filter((e) => e.instrumentId === i.id && e.kind === 'calibration').length >= 2, `${i.id} has history`);
  });

  test('no run starts on a weekend, on any load day', () => {
    for (const now of LOAD_DAYS) {
      const d = buildSampleLab(now);
      const clock = new LabClock(now);
      for (const b of d.bookings) {
        const ymd = b.start.slice(0, 10);
        const dayNum = Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86_400_000;
        if (dayNum === clock.today) continue;
        assert.ok(!clock.isWeekend(dayNum), `${b.id} starts on a weekend (${ymd}) when loaded ${now.toISOString()}`);
      }
      assert.equal(new Set(d.bookings.filter((b) => b.instrumentId !== 'HPLC-3').map((b) => b.instrumentId + b.start)).size, d.bookings.filter((b) => b.instrumentId !== 'HPLC-3').length);
    }
  });

  test('bookings of one instrument never overlap', () => {
    for (const now of LOAD_DAYS) {
      const d = buildSampleLab(now);
      for (const inst of d.instruments) {
        const list = d.bookings.filter((b) => b.instrumentId === inst.id && b.status !== 'cancelled').sort((a, b) => ms(a.start) - ms(b.start));
        for (let i = 1; i < list.length; i++) assert.ok(ms(list[i].start) >= ms(list[i - 1].end), `${inst.id}: ${list[i - 1].id} overlaps ${list[i].id}`);
      }
    }
  });
});

describe('HPLC-3 through the real engine, every load weekday', () => {
  for (const now of LOAD_DAYS) {
    const label = now.toUTCString().slice(0, 16);
    test(`14 runs, 9 affected, 5 cleared; 2.2 gives 11; 0.9 is no failure (${label})`, () => {
      const d = buildSampleLab(now);
      const a = assessImpact(inputFor(d, trigger(d, 1.4), 'HPLC-3', at(d, 0, '09:20')));
      assert.equal(a.runs.length, 14, `runs ${a.runs.map((r) => r.bookingId)}`);
      assert.deepEqual([a.summary.affected, a.summary.cleared], [9, 5]);
      assert.deepEqual(owners(a), { 'priya/STAB': 4, 'daniel/REL': 3, 'lukas/TT': 2 });
      assert.deepEqual(a.runs.filter((r) => r.verdict === 'affected').map((r) => r.bookingId), ['R01', 'R04', 'R06', 'R08', 'R09', 'R11', 'R12', 'R13', 'R14']);
      const reason = (id: string) => a.runs.find((r) => r.bookingId === id)!.reasons[0];
      assert.equal(reason('R02').code, 'within_tolerance'); assert.equal(reason('R02').setPoint, 25);
      assert.equal(reason('R03').code, 'within_tolerance'); assert.equal(reason('R03').pointFailed, true);
      assert.equal(reason('R05').code, 'not_used_by_method');
      assert.equal(reason('R07').code, 'within_tolerance'); assert.equal(reason('R07').setPoint, 60);
      assert.equal(reason('R13').setPoint, null);
      assert.equal(reason('R13').error, 1.4);
      assert.ok(!a.runs.some((r) => r.bookingId === 'R00' || r.bookingId === 'R15'), 'cancelled and post-visit bookings stay out');
      assert.equal(a.failures[0].failingPoints[0].startCheckCode, 'OVEN-WK');
      assert.ok(a.failures[0].ignoredEvidence.some((e) => e.checkCode === 'SST'));
      assert.equal(a.upcomingBookingIds.length >= 1, true);

      assert.equal(assessImpact(inputFor(d, trigger(d, 2.2), 'HPLC-3', at(d, 0, '09:20'))).summary.affected, 11);
      assert.throws(() => assessImpact(inputFor(d, trigger(d, 0.9), 'HPLC-3', at(d, 0, '09:20'))), (e: { code?: string }) => e.code === 'trigger_not_failing');
    });

    test(`60 °C also fails: 105 runs, 20 affected, 85 cleared, 5 Jira issues (${label})`, () => {
      const d = buildSampleLab(now);
      const a = assessImpact(inputFor(d, trigger(d, 1.4, 1.2), 'HPLC-3', at(d, 0, '09:20')));
      assert.equal(a.runs.length, 105);
      assert.deepEqual([a.summary.affected, a.summary.cleared], [20, 85]);
      assert.deepEqual(owners(a), { 'priya/STAB': 4, 'daniel/REL': 3, 'lukas/TT': 2, 'aiko/PD': 6, 'maya/PD': 5 });
      const f = a.failures[0].failingPoints;
      const p40 = f.find((p) => p.point === 40)!, p60 = f.find((p) => p.point === 60)!;
      assert.equal(p40.startCheckCode, 'OVEN-WK');
      assert.equal(p60.startCheckCode, null);
      assert.equal(p60.startEvidenceKind, 'calibration');
      const days = (w: { start: string | null; end: string }) => Math.round((ms(w.end) - ms(w.start!)) / 86400e3);
      assert.ok(days(p40) >= 7 && days(p40) <= 14, `40 °C window ${days(p40)} days`);
      assert.ok(days(p60) >= 180 && days(p60) <= 186, `60 °C window ${days(p60)} days`);
      assert.equal(a.runs.filter((r) => r.verdict === 'affected' && r.methodId === 'M-PEP-204').length, 11);
      assert.equal(a.byOwnerProject.filter((g) => g.affected.length).length, 5);
    });
  }
});

describe('other seeded states and scenarios', () => {
  const d = buildSampleLab(LOAD_DAYS[0]);
  const T = new LabClock(LOAD_DAYS[0]).today;
  const clock = new LabClock(LOAD_DAYS[0]);

  test('board states: BAL-2 overdue, CENT-1 locked, PLATE-1 due soon, HPLC-3 pending', () => {
    const get = (id: string) => d.instruments.find((i) => i.id === id)!;
    assert.ok(get('BAL-2').calibrationDue < clock.ymd(T));
    assert.equal(get('BAL-2').calibrationDue, clock.ymd(T - 12));
    assert.equal(get('CENT-1').status, 'locked');
    assert.match(get('CENT-1').lockReason ?? '', /rotor/i);
    assert.equal(get('PLATE-1').calibrationDue, clock.ymd(T + 12));
    assert.equal(get('HPLC-1').calibrationDue, clock.ymd(T + 62));
    assert.equal(get('HPLC-2').calibrationDue, clock.ymd(T + 122));
    assert.equal(get('BAL-1').calibrationDue, clock.ymd(T + 165));
    assert.ok(get('HPLC-3').calibrationDue >= clock.ymd(T + 15));
    const pending = d.evidence.find((e) => e.id === 'ev-hplc3-visit-pending')!;
    assert.deepEqual(pending.results, []);
    assert.equal(pending.kind, 'calibration');
    const cert = JSON.parse(pending.note!).certificate as { parameterKey: string; point: number; asFoundError: number }[];
    assert.equal(cert.find((c) => c.parameterKey === 'column_oven_temp' && c.point === 40)!.asFoundError, 1.4);
  });

  test('DEV-001 is closed history from the engine: 8 runs, 6 affected, 2 cleared, dispositions 3/2/1', () => {
    const dev = d.deviations[0];
    assert.equal(dev.number, 'DEV-001');
    assert.equal(dev.status, 'closed');
    assert.equal(dev.runs.length, 8);
    const aff = dev.runs.filter((r) => r.verdict === 'affected');
    assert.equal(aff.length, 6);
    assert.equal(dev.runs.length - aff.length, 2);
    const count = (x: string) => aff.filter((r) => r.disposition === x).length;
    assert.deepEqual([count('accept'), count('retest'), count('discard')], [3, 2, 1]);
    assert.ok(aff.filter((r) => r.disposition === 'accept').every((r) => r.justification.length > 20));
    assert.ok(dev.runs.filter((r) => r.verdict === 'cleared').every((r) => r.disposition === null));
  });

  test('S3: PIP-200 monthly check -1.1 % at 200 µL: window from T-31, 12 runs, 7 cleared, 5 affected', () => {
    const t: EvidenceEvent = { id: 'p', labId: 'sample', instrumentId: 'PIP-200', kind: 'check', checkCode: 'PIP-MONTH', measuredAt: at(d, 0, '09:00'), outcome: 'fail',
      covers: [{ parameterKey: 'volume_200ul', points: [200] }], results: [{ parameterKey: 'volume_200ul', point: 200, asFoundError: -1.1 }] };
    const a = assessImpact(inputFor(d, t, 'PIP-200', at(d, 0, '09:00')));
    assert.equal(a.runs.length, 12);
    assert.equal(a.runs.filter((r) => r.methodId === 'M-HCP-204' && r.verdict === 'cleared').length, 7);
    assert.equal(a.runs.filter((r) => r.methodId === 'M-QPCR-204' && r.verdict === 'affected').length, 5);
    assert.equal(a.failures[0].failingPoints[0].startCheckCode, 'PIP-MONTH');
  });

  test('S2: BAL-1 daily check +0.6 mg at 100 g: 4 weigh-ins, 2 affected, 2 cleared', () => {
    const t: EvidenceEvent = { id: 'b', labId: 'sample', instrumentId: 'BAL-1', kind: 'check', checkCode: 'BAL-DAILY', measuredAt: at(d, 0, '07:45'), outcome: 'fail',
      covers: [{ parameterKey: 'accuracy_100g', points: [100] }], results: [{ parameterKey: 'accuracy_100g', point: 100, asFoundError: 0.6 }] };
    const a = assessImpact(inputFor(d, t, 'BAL-1', at(d, 0, '07:45')));
    assert.equal(a.runs.length, 4);
    assert.deepEqual([a.summary.affected, a.summary.cleared], [2, 2]);
    assert.equal(a.failures[0].failingPoints[0].startCheckCode, 'BAL-DAILY');
  });

  test('S4: a 72 h potency booking straddles the last INC-CO2-1 mapping', () => {
    const cal = d.evidence.find((e) => e.id === 'ev-inc-co2-1-cal-140')!;
    const b = d.bookings.find((x) => x.id === 'CO2-01')!;
    assert.ok(ms(b.start) < ms(cal.measuredAt) && ms(b.end) > ms(cal.measuredAt));
  });

  test('reset deletes only the sample lab', async () => {
    const store = new MemoryStore();
    await store.upsertLab({ id: 'main', name: 'My lab', timeZone: 'America/New_York', isSample: false, settings: { reminderLeadDays: 14 }, rowVersion: 1 });
    await store.insertPeople([{ id: 'me', labId: 'main', name: 'Me', role: 'manager', accountId: 'acc-1', isSample: false }]);
    await loadSampleLab(store, LOAD_DAYS[0]);
    const deleted = await resetSampleLab(store);
    assert.ok(deleted.bookings > 200);
    assert.equal(await store.getLab('sample'), null);
    assert.equal((await store.listInstruments('sample')).length, 0);
    assert.equal((await store.listPeople('main')).length, 1);
    assert.ok(await store.getLab('main'));
    assert.deepEqual(await resetSampleLab(store), (await resetSampleLab(store)));
  });
});

describe('S5 reference chain data', () => {
  for (const now of LOAD_DAYS) {
    test(`the records of SAMPLE-LAB section 11 exist and the arithmetic holds (${now.toUTCString().slice(0, 16)})`, async () => {
      const store = new MemoryStore();
      const { data } = await loadSampleLabWithData(store, now, { scenario: 'chain' });
      const run = data.guide.chain!;
      assert.ok(run);
      assert.equal((await store.listInstruments('sample')).length, 15);
      const BAL = await store.listEvidence('sample', 'BAL-1');
      const questioned = BAL.filter((e) => run.meta[e.id]?.state === 'questioned');
      assert.ok(questioned.length >= 23 && questioned.length <= 26, `questioned 10 g checks ${questioned.length}`);
      const goodBefore = BAL.filter((e) => run.meta[e.id]?.state === 'valid' && e.covers.some((c) => c.parameterKey === 'accuracy_10g' && c.points?.includes(10)) && e.checkCode === 'BAL-DAILY');
      assert.equal(goodBefore.length, 1);
      // level 1: window from the last 10 g check not made with W-010 after the failure to the engine run: 14 bookings
      const w1 = await store.bookingsInWindow('sample', 'BAL-1', goodBefore[0].measuredAt, run.engineRunAt);
      assert.equal(w1.length, 14);
      const bound = 0.2 + 0.18;
      const tolOf = (b: (typeof w1)[number]) => (data.methods.find((m) => m.id === b.methodId)!.requirements.find((r) => r.parameterKey === 'accuracy_10g')!.tolerance as number);
      const load = (b: (typeof w1)[number]) => b.setPoints.accuracy_10g as number;
      const inRange = (b: (typeof w1)[number]) => load(b) >= 0.2 && load(b) <= 10;
      assert.equal(w1.filter((b) => inRange(b) && bound > tolOf(b)).length, 5);
      assert.equal(w1.filter((b) => inRange(b) && bound <= tolOf(b)).length, 4);
      assert.equal(w1.filter((b) => !inRange(b)).length, 5);
      // level 2
      const err = (id: string) => Math.abs(data.evidence.find((e) => e.id === id)!.results[0].asFoundError as number);
      assert.ok(Math.abs(err('EV-P1000-M-12') + (0.38 / 1000) * 100 - 0.348) < 0.01);
      assert.ok(err('EV-P1000-M-12') + (0.38 / 1000) * 100 <= 0.6);
      assert.ok(Math.abs(err('EV-P200-M-31') + (0.38 / 200) * 100 - 0.64) < 1e-9);
      assert.ok(err('EV-P200-M-31') + (0.38 / 200) * 100 > 0.6);
      assert.ok(Math.abs(err('EV-P10-M-20') + (0.38 / 10) * 100 - 4.7) < 1e-9);
      const p200 = await store.bookingsInWindow('sample', 'PIP-200', data.evidence.find((e) => e.id === 'EV-P200-M-62')!.measuredAt, run.engineRunAt);
      assert.equal(p200.length, 20);
      const tol = (b: (typeof p200)[number]) => data.methods.find((m) => m.id === b.methodId)!.requirements.find((r) => r.parameterKey === 'volume_200ul')!.tolerance as number;
      assert.equal(p200.filter((b) => 0.64 > tol(b)).length, 6);
      assert.equal(p200.filter((b) => b.methodId === 'M-HCP-204').length, 7);
      assert.equal(p200.filter((b) => b.methodId === 'M-QPCR-204').length, 5);
      assert.equal(p200.filter((b) => b.methodId === 'M-POT-204').length, 2);
      const p10 = await store.bookingsInWindow('sample', 'PIP-10', data.evidence.find((e) => e.id === 'EV-P10-M-50')!.measuredAt, data.evidence.find((e) => e.id === 'EV-P10-S-12')!.measuredAt);
      assert.equal(p10.length, 5);
      assert.ok(run.meta['EV-P10-S-12'].independent);
      assert.ok(Math.abs(err('EV-P10-S-12')) <= 1.2);
      // owners of the 11 affected runs
      const aff = [...w1.filter((b) => inRange(b) && bound > tolOf(b)), ...p200.filter((b) => 0.64 > tol(b))];
      const by: Record<string, number> = {};
      for (const b of aff) by[`${b.ownerId}/${b.projectKey}`] = (by[`${b.ownerId}/${b.projectKey}`] ?? 0) + 1;
      assert.deepEqual(by, { 'aiko/PD': 2, 'maya/PD': 1, 'daniel/REL': 3, 'lukas/TT': 2, 'priya/STAB': 3 });
    });
  }

  test('W-010 recorded from the pending certificate reproduces the complete chain',async()=>{
    const store=new MemoryStore();
    for(const now of LOAD_DAYS){
    const { data }=await loadSampleLabWithData(store, now, {scenario:'chain'});
    const visit=data.evidence.find(e=>e.id===data.guide.chain!.pendingEventId)!;
    const {recordEvidence}=await import('../../src/services/evidence/record');
    const r=await recordEvidence(store,'sample',{instrumentId:visit.instrumentId,kind:'calibration',visitId:visit.id, measuredAt:visit.measuredAt,results: JSON.parse(visit.note!).certificate},'qa',now.toISOString());
    assert.equal(r.event.id,visit.id);
    const totals=r.assessment!.chain!.totals;
    assert.deepEqual([totals.examined,totals.affected,totals.cleared],[39,11,28],now.toISOString());
    }
  });
});
