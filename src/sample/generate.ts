// The sample lab generator: SAMPLE-LAB.md as deterministic data relative to the load day T in the lab's time zone.
// Pure (no store, no clock besides `now`): the same `now` day and scenario always give the same lab.
import { assessImpact } from '../domain/impact';
import type { Coverage, PointResult } from '../domain/impact';
import type { Booking, Deviation, DeviationRun, EvidenceEvent, Instrument, Method, StoredAssessment } from '../domain/types';
import { buildInstruments, instrumentSpecs, lab, methods, people, projects, SAMPLE_LAB_ID, type SampleScenario } from './catalog';
import { Rng, round } from './rng';
import { hm, LabClock, toDate } from './time';

export interface ChainEvidenceMeta {
  subject: string;
  /** Reference standards or instruments this record was made with (SAMPLE-LAB 11.2). */
  usedReferenceIds: string[];
  /** False when the record depends on the questioned reference W-010. */
  independent: boolean;
  state: 'valid' | 'questioned';
}

export interface SampleLabData {
  scenario: SampleScenario;
  /** The load day as YYYY-MM-DD in the lab time zone. */
  today: string;
  lab: typeof lab;
  people: typeof people;
  projects: typeof projects;
  instruments: Instrument[];
  methods: Method[];
  bookings: Booking[];
  evidence: EvidenceEvent[];
  assessments: StoredAssessment[];
  deviations: Deviation[];
  /** What the demo flows start from; ids of the records the tests and the other parts look up. */
  guide: {
    hplc3: { instrumentId: 'HPLC-3'; pendingEventId: string; visitAt: string; windowRunIds: string[]; historyRunCount: number };
    closedDeviationId: string;
    chain: null | { triggerInstrumentId: 'W-010'; pendingEventId: string; measuredAt: string; engineRunAt: string; meta: Record<string, ChainEvidenceMeta> };
  };
}

const S = SAMPLE_LAB_ID;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const seq = (prefix: string, from: number, to: number, width = 2) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${pad(from + i, width)}`);

export function buildSampleLab(nowInput: Date | string | number, scenario: SampleScenario = 'default'): SampleLabData {
  const now = toDate(nowInput);
  const clock = new LabClock(now);
  const chain = scenario === 'chain';
  const rng = new Rng(20260214);
  const nowMs = now.getTime();
  const T = clock.today;

  const instruments = buildInstruments(clock, scenario);
  const specs = new Map(instrumentSpecs(scenario).map((s) => [s.id, s]));
  const methodById = new Map(methods.map((m) => [m.id, m]));
  const bookings: Booking[] = [];
  const evidence: EvidenceEvent[] = [];
  const chainMeta: Record<string, ChainEvidenceMeta> = {};

  // ---------- bookings ----------

  interface BookingSpec {
    id: string; inst: string; owner: string; project: string; method: string | null; samples: string[];
    day: number; from: number | string; to?: number | string; minutes?: number;
    status?: Booking['status']; setPoints?: Record<string, number | null>; source?: Booking['source']; notes?: string;
  }
  const mins = (v: number | string) => (typeof v === 'string' ? hm(v) : v);
  function defaultSetPoints(inst: string, methodId: string | null): Record<string, number | null> {
    const m = methodId ? methodById.get(methodId) : undefined;
    const spec = specs.get(inst)!;
    const out: Record<string, number | null> = {};
    for (const r of m?.requirements ?? []) {
      const applies = r.instrumentIds ? r.instrumentIds.includes(inst) : spec.parameters.some((p) => p.key === r.parameterKey);
      if (applies) out[r.parameterKey] = r.setPoint;
    }
    return out;
  }
  function book(s: BookingSpec): Booking {
    const start = mins(s.from);
    const end = s.to !== undefined ? mins(s.to) : start + (s.minutes ?? 120);
    const b: Booking = {
      id: s.id, labId: S, instrumentId: s.inst, ownerId: s.owner, projectKey: s.project, methodId: s.method, samples: s.samples,
      setPoints: s.setPoints ?? defaultSetPoints(s.inst, s.method),
      start: clock.iso(s.day, start), end: clock.iso(s.day, end),
      status: s.status ?? 'booked', source: s.source ?? 'sample', notes: s.notes ?? '',
      displacedByDeviationId: null, createdByAccountId: null, rowVersion: 1,
    };
    if (!s.status) b.status = Date.parse(b.end) < nowMs ? 'completed' : 'booked';
    bookings.push(b);
    return b;
  }
  const bookW = (offset: number, s: Omit<BookingSpec, 'day'>) => book({ ...s, day: clock.workDay(offset) });

  // ---------- evidence ----------

  interface EvSpec {
    id: string; inst: string; kind: 'calibration' | 'check'; code?: string; day: number; at: number | string; outcome?: 'pass' | 'fail';
    covers: Coverage[]; results?: PointResult[]; note?: string; certificateRef?: string; recordedAfterDays?: number;
  }
  function ev(s: EvSpec): EvidenceEvent {
    const measuredAt = clock.iso(s.day, mins(s.at));
    const e: EvidenceEvent = {
      id: s.id, labId: S, instrumentId: s.inst, kind: s.kind, ...(s.code ? { checkCode: s.code } : {}),
      measuredAt, outcome: s.outcome ?? 'pass', covers: s.covers, results: s.results ?? [],
      recordedAt: s.recordedAfterDays ? clock.iso(s.day + s.recordedAfterDays, hm('15:00')) : measuredAt, recordedByAccountId: null,
      ...(s.certificateRef ? { certificateRef: s.certificateRef } : {}), ...(s.note ? { note: s.note } : {}),
    };
    evidence.push(e);
    return e;
  }
  const dayOff = (day: number) => day - T;
  const allCovers = (inst: string): Coverage[] => specs.get(inst)!.parameters.map((p) => ({ parameterKey: p.key, points: null }));

  /** A passing calibration: every parameter and point read within 40 % of its limit; `fixed` overrides [asFound, asLeft] by `key@point`. */
  function calibration(inst: string, day: number, id: string, fixed: Record<string, [number, number]> = {}, certificateRef?: string, at = '10:00') {
    const spec = specs.get(inst)!;
    const results: PointResult[] = [];
    for (const p of spec.parameters) {
      for (const point of p.points.length ? p.points : [null]) {
        const key = `${p.key}@${point ?? 'null'}`;
        const digits = p.acceptanceLimit < 0.1 ? 3 : p.acceptanceLimit < 1 ? 2 : 1;
        const f = fixed[key];
        const asFound = f ? f[0] : round((rng.float() < 0.5 ? -1 : 1) * (0.1 + 0.3 * rng.float()) * p.acceptanceLimit, digits);
        const asLeft = f ? f[1] : round(asFound * 0.3, digits);
        results.push({ parameterKey: p.key, point, asFoundError: asFound, asLeftError: asLeft });
      }
    }
    return ev({ id, inst, kind: 'calibration', day, at, covers: allCovers(inst), results, certificateRef: certificateRef ?? `SAMPLE-CERT-${inst}-${pad(Math.abs(dayOff(day)), 3)}`, recordedAfterDays: 2 });
  }
  const checkRecord = (inst: string, code: string, day: number, at: string | number, results: PointResult[], id: string, note?: string) => {
    const c = specs.get(inst)!.checks.find((x) => x.code === code)!;
    return ev({ id, inst, kind: 'check', code, day, at, covers: c.covers, results, note });
  };

  // =====================================================================
  // HPLC-3: the main scenario (SAMPLE-LAB section 7)
  // =====================================================================
  // Days of the 14 window runs: nine distinct weekdays in order, compressed against the weekends so no day is shared.
  const group: Record<number, number> = {};
  {
    let prev = Number.POSITIVE_INFINITY;
    for (let off = -1; off >= -9; off--) {
      let d = Math.min(clock.workDay(off), prev - 1);
      while (clock.isWeekend(d)) d--;
      group[off] = d;
      prev = d;
    }
  }
  const std = (n: number) => n; // keeps the tables below readable
  interface RunRow { id: string; off: number; from: string; to: string; owner: string; project: string; method: string; samples: string[]; extra?: Partial<BookingSpec> }
  const stab = (cond: string, m: number, n = 6) => seq(`STB-L117-2312-${cond}-M${pad(m)}-`, 1, n);
  const runs: RunRow[] = [
    { id: 'R01', off: -9, from: '13:00', to: '17:30', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: stab('25C60', 6) },
    { id: 'R02', off: -8, from: '08:30', to: '13:00', owner: 'daniel', project: 'REL', method: 'M-SEC-204', samples: seq('REL-DS204-2406-', 1, 4, 3) },
    { id: 'R03', off: -8, from: '13:30', to: '19:00', owner: 'maya', project: 'PD', method: 'M-RPP-204', samples: seq('PD204-PC-U07-S', 1, 4) },
    { id: 'R04', off: -7, from: '08:00', to: '14:30', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: stab('40C75', 6) },
    { id: 'R05', off: -7, from: '15:00', to: '18:00', owner: 'lukas', project: 'REL', method: 'M-BNOH-301', samples: seq('REL-L117-2406-', 11, 13, 3) },
    { id: 'R06', off: -6, from: '08:30', to: '16:00', owner: 'daniel', project: 'REL', method: 'M-RPA-117', samples: seq('REL-L117-2406-', 1, 6, 3) },
    { id: 'R07', off: -5, from: '09:00', to: '14:00', owner: 'aiko', project: 'PD', method: 'M-PEP-204', samples: seq('PD204-PC-U08-S', 1, 2) },
    { id: 'R08', off: -5, from: '14:30', to: '19:30', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: stab('5C', 6) },
    { id: 'R09', off: -4, from: '08:30', to: '13:30', owner: 'daniel', project: 'REL', method: 'M-RPA-117', samples: seq('REL-L117-2406-', 7, 10, 3) },
    { id: 'R10', off: -4, from: '14:00', to: '18:30', owner: 'maya', project: 'PD', method: 'M-RPP-204', samples: seq('PD204-PC-U07-S', 5, 8) },
    { id: 'R11', off: -3, from: '09:00', to: '15:00', owner: 'lukas', project: 'TT', method: 'M-RPA-117', samples: seq('TT204-CMO1-PV-', 1, 6) },
    { id: 'R12', off: -2, from: '08:30', to: '13:00', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: stab('25C60', 9) },
    { id: 'R13', off: -2, from: '13:30', to: '17:30', owner: 'lukas', project: 'TT', method: 'M-RPA-117', samples: seq('TT204-CMO1-PV-', 7, 12),
      extra: { setPoints: {}, source: 'csv', notes: 'Imported from the instrument CSV log; the set point was not recorded.' } },
    { id: 'R14', off: -1, from: '07:00', to: '09:30', owner: 'daniel', project: 'REL', method: 'M-RPA-117', samples: seq('REL-L117-2406-', 14, 18, 3) },
  ];
  for (const r of runs) book({ id: r.id, inst: 'HPLC-3', owner: r.owner, project: r.project, method: r.method, samples: r.samples, day: group[r.off], from: r.from, to: r.to, ...r.extra });
  // one cancelled booking inside the window: never a run
  book({ id: 'R00', inst: 'HPLC-3', owner: 'aiko', project: 'PD', method: 'M-PEP-204', samples: seq('PD204-PC-U08-S', 3, 4), day: group[-6], from: '17:00', to: '19:00', status: 'cancelled' });

  // after the visit (not in the window): R15 and the future booking F01
  const visitDay = T - 1; // the calibration visit is a service-engineer event on the literal calendar day T-1
  const r15Day = clock.isWeekend(visitDay) ? clock.weekdayOnOrAfter(T) : visitDay;
  book({ id: 'R15', inst: 'HPLC-3', owner: 'maya', project: 'PD', method: 'M-RPP-204', samples: seq('PD204-PC-U07-S', 9, 12), day: r15Day, from: '14:00', to: '18:00' });
  book({ id: 'F01', inst: 'HPLC-3', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: stab('40C75', 9), day: clock.workDay(1), from: '09:00', to: '13:00', status: 'booked' });

  // history T-183 to T-10: the ten peptide-map runs at 60 °C, then the filler runs
  const calDay = clock.workDay(-183);
  const pepRows: [number, string][] = [[-170, 'aiko'], [-152, 'maya'], [-131, 'aiko'], [-118, 'maya'], [-97, 'aiko'], [-81, 'maya'], [-66, 'aiko'], [-49, 'maya'], [-33, 'aiko'], [-21, 'maya']];
  const pepDays = new Set<number>();
  pepRows.forEach(([off, owner], i) => {
    const day = clock.workDay(off);
    pepDays.add(day);
    book({ id: `H${pad(i + 1)}`, inst: 'HPLC-3', owner, project: 'PD', method: 'M-PEP-204', samples: seq('PD204-PC-U08-S', 3 + i * 2, 4 + i * 2), day, from: '09:00', to: '14:00' });
  });
  const lastHistory = clock.prevWeekday(group[-9]);
  const candidates: number[] = [];
  for (let d = calDay + 1; d <= lastHistory; d++) if (!clock.isWeekend(d) && !pepDays.has(d)) candidates.push(d);
  const fillerDays = rng.shuffle(candidates).slice(0, 81).sort((a, b) => a - b);
  const mix = rng.shuffle([...Array(32).fill('M-RPA-117'), ...Array(18).fill('M-SEC-204'), ...Array(14).fill('M-RPP-204'), ...Array(17).fill('M-BNOH-301')] as string[]);
  const dur: Record<string, [number, number]> = { 'M-RPA-117': [270, 450], 'M-SEC-204': [180, 240], 'M-RPP-204': [240, 300], 'M-BNOH-301': [150, 180] };
  let relRpa = 1, relSec = 1, rppN = 1, bnN = 1, ttN = 13, stabN = 0;
  const conds = ['25C60', '40C75', '5C'];
  fillerDays.forEach((day, i) => {
    const method = mix[i];
    const start = 480 + 30 * rng.int(0, 4);
    const [lo, hi] = dur[method];
    const minutes = Math.round((lo + rng.int(0, hi - lo)) / 15) * 15;
    let owner: string, project: string, samples: string[];
    if (method === 'M-RPA-117') {
      const pick = rng.int(0, 2);
      if (pick === 0) { owner = 'priya'; project = 'STAB'; samples = stab(conds[stabN++ % 3].replace('C', 'C'), 3 + (stabN % 3) * 3); samples = samples.map((s) => s.replace('2312', '2306')); }
      else if (pick === 1) { owner = 'daniel'; project = 'REL'; samples = seq('REL-L117-2405-', relRpa, relRpa + 3, 3); relRpa += 4; }
      else { owner = 'lukas'; project = 'TT'; samples = seq('TT204-CMO1-PV-', ttN, ttN + 5); ttN += 6; samples = samples.map((s) => `${s}H`); }
    } else if (method === 'M-SEC-204') { owner = 'daniel'; project = 'REL'; samples = seq('REL-DS204-2405-', relSec, relSec + 3, 3); relSec += 4; }
    else if (method === 'M-RPP-204') { owner = rng.float() < 0.5 ? 'maya' : 'aiko'; project = 'PD'; samples = seq('PD204-PC-U06-S', rppN, rppN + 3); rppN += 4; }
    else { owner = 'lukas'; project = 'REL'; samples = seq('REL-FB301-2405-', bnN, bnN + 2, 3); bnN += 3; }
    book({ id: `HX${pad(i + 1, 3)}`, inst: 'HPLC-3', owner, project, method, samples, day, from: start, minutes });
  });

  // evidence on HPLC-3: two calibrations, weekly oven checks (40 °C only), system suitability on every run day
  calibration('HPLC-3', clock.workDay(-366), 'ev-hplc3-cal-366');
  calibration('HPLC-3', calDay, 'ev-hplc3-cal-183', {
    'column_oven_temp@25': [0.2, 0.1], 'column_oven_temp@40': [0.3, 0.1], 'column_oven_temp@60': [0.2, 0.1], 'flow_accuracy@1': [0.4, 0.4],
  }, 'AGL-CS-2026-060311');
  const ovenWeekly: { day: number; err: number }[] = [{ day: group[-9], err: 0.3 }];
  for (let off = -16; off >= -177; off -= 7) ovenWeekly.push({ day: clock.workDay(off), err: round(0.1 + 0.25 * rng.float(), 2) });
  ovenWeekly.forEach((w, i) => checkRecord('HPLC-3', 'OVEN-WK', w.day, '11:30', [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: w.err }], `ev-hplc3-oven-wk-${pad(dayOff(w.day) * -1, 3)}`));
  const sstDays = new Map<number, number>();
  for (const b of bookings.filter((x) => x.instrumentId === 'HPLC-3' && x.status !== 'cancelled' && x.id !== 'F01')) {
    const day = Math.floor(Date.parse(b.start) / 86_400_000 + (Date.parse(b.start) < 0 ? 0 : 0)); // placeholder, replaced below
    void day;
  }
  // system suitability: one record an hour before the first run of each run day
  const hplc3ByDay = new Map<number, number>();
  const bookingDays = new Map<string, number>();
  // recompute days from the specs we created: walk the bookings in creation order via their ids
  const dayOf = (b: Booking) => { const ymd = b.start.slice(0, 10); return Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 86_400_000; };
  const startMinutes = (b: Booking) => hm(b.start.slice(11, 16));
  void sstDays; void bookingDays;
  for (const b of bookings.filter((x) => x.instrumentId === 'HPLC-3' && x.status !== 'cancelled' && x.status !== 'booked' || (x.instrumentId === 'HPLC-3' && x.id === 'R15'))) {
    const d = dayOf(b);
    const m = startMinutes(b);
    hplc3ByDay.set(d, Math.min(hplc3ByDay.get(d) ?? 1e9, m));
  }
  for (const [d, first] of hplc3ByDay) {
    checkRecord('HPLC-3', 'SST', d, Math.max(first - 60, 330), [], `ev-hplc3-sst-${clock.ymd(d)}`, 'Flow, retention time, resolution and injection precision within limits.');
  }
  // the calibration visit of T-1 10:00: certificate pending. Carries the certificate values as data for the Record form.
  const visitAt = clock.iso(visitDay, hm('10:00'));
  const certificate = [
    { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 40, asFoundError: 1.4, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 60, asFoundError: 0.4, asLeftError: 0.1 },
    { parameterKey: 'flow_accuracy', point: 1.0, asFoundError: 0.3, asLeftError: 0.3 },
    { parameterKey: 'wavelength_accuracy', point: 254, asFoundError: 0.4, asLeftError: 0.4 },
  ];
  ev({ id: 'ev-hplc3-visit-pending', inst: 'HPLC-3', kind: 'calibration', day: visitDay, at: '10:00', outcome: 'pass', covers: [], results: [],
    certificateRef: 'AGL-CS-2026-121044', note: JSON.stringify({ certificate }) });

  // =====================================================================
  // HPLC-1 and HPLC-2: quiet instruments with about 40 runs each
  // =====================================================================
  const quietMix = ['M-RPA-117', 'M-RPA-117', 'M-SEC-204', 'M-RPP-204', 'M-BNOH-301', 'M-PEP-204'];
  const ownerFor = (method: string): [string, string] => {
    if (method === 'M-RPA-117') return rng.pick([['priya', 'STAB'], ['daniel', 'REL'], ['lukas', 'TT']] as [string, string][]);
    if (method === 'M-SEC-204') return ['daniel', 'REL'];
    if (method === 'M-BNOH-301') return ['lukas', 'REL'];
    return [rng.float() < 0.5 ? 'maya' : 'aiko', 'PD'];
  };
  for (const [n, lastCal, ovenErr] of [[1, -120, 0.4], [2, -60, 0.2]] as [number, number, number][]) {
    const inst = `HPLC-${n}`;
    const days: number[] = [];
    for (let d = clock.workDay(-183); d <= clock.workDay(7); d++) if (!clock.isWeekend(d)) days.push(d);
    const chosen = rng.shuffle(days).slice(0, 40).sort((a, b) => a - b);
    chosen.forEach((day, i) => {
      const method = rng.pick(quietMix);
      const [owner, project] = ownerFor(method);
      const k = i + 1;
      const samples = project === 'STAB' ? stab(rng.pick(conds), rng.pick([3, 6, 9]), 6).map((s) => s.replace('2312', '2309'))
        : project === 'TT' ? seq(`TT204-CMO1-PV-${n}`, 1, 4, 2) : project === 'PD' ? seq(`PD204-PC-U0${n + 4}-S`, 1, 2) : seq(`REL-DS204-240${n}-`, k * 4 - 3, k * 4, 3);
      book({ id: `${inst}-${pad(k, 3)}`, inst, owner, project, method, samples, day, from: 480 + 30 * rng.int(0, 4), minutes: 240 + 15 * rng.int(0, 12) });
    });
    calibration(inst, clock.workDay(lastCal - 182), `ev-${inst.toLowerCase()}-cal-${-lastCal + 182}`);
    calibration(inst, clock.workDay(lastCal), `ev-${inst.toLowerCase()}-cal-${-lastCal}`, { 'column_oven_temp@40': [ovenErr, round(ovenErr * 0.3, 2)] });
    for (let off = lastCal + 7; off <= -3; off += 7) {
      const day = clock.workDay(off);
      checkRecord(inst, 'OVEN-WK', day, '11:30', [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: round(0.1 + 0.25 * rng.float(), 2) }], `ev-${inst.toLowerCase()}-oven-wk-${pad(-off, 3)}`);
    }
    const seen = new Set<number>();
    for (const b of bookings.filter((x) => x.instrumentId === inst && x.status === 'completed')) {
      const d = dayOf(b);
      if (seen.has(d)) continue;
      seen.add(d);
      checkRecord(inst, 'SST', d, Math.max(startMinutes(b) - 60, 330), [], `ev-${inst.toLowerCase()}-sst-${clock.ymd(d)}`, 'Flow, retention time, resolution and injection precision within limits.');
    }
  }

  // =====================================================================
  // BAL-1, W-010, pipettes: S2, S3 and the reference chain S5 (SAMPLE-LAB sections 9 and 11)
  // =====================================================================
  const bal1Cal = calibration('BAL-1', clock.workDay(-200), 'EV-BAL1-C1', { 'accuracy_10g@10': [0.03, 0.01], 'accuracy_100g@100': [0.10, 0.03] });
  calibration('BAL-1', clock.workDay(-565), 'ev-bal-1-cal-565');
  void bal1Cal;
  // older weighings, before every window
  [-110, -96, -83, -70, -58, -47].forEach((off, i) => bookW(off, {
    id: `BAL1-${pad(i + 1)}`, inst: 'BAL-1', owner: ['priya', 'daniel', 'lukas'][i % 3], project: ['STAB', 'REL', 'TT'][i % 3], method: 'M-RPA-117',
    samples: [`STD-L117-2406-${pad(i + 1)}`], from: '09:00', minutes: 30, setPoints: { accuracy_100g: 0.025 },
  }));
  // daily 100 g check on every working day up to the last one before T
  const lastDaily = clock.weekdayOnOrBefore(T - 1);
  for (let d = clock.weekdayOnOrAfter(T - 60); d <= lastDaily; d = clock.nextWeekday(d)) {
    checkRecord('BAL-1', 'BAL-DAILY', d, '07:50', [{ parameterKey: 'accuracy_100g', point: 100, asFoundError: round(-0.15 + 0.3 * rng.float(), 2) }], `EV-BAL1-D100-T${dayOff(d)}`);
  }
  // weekly low-load check
  for (const off of [-5, -12, -19, -26, -33, -40]) {
    checkRecord('BAL-1', 'BAL-LOW', clock.workDay(off), '08:00', [{ parameterKey: 'accuracy_200mg', point: 0.2, asFoundError: round(-0.02 + 0.04 * rng.float(), 2) }], `EV-BAL1-LOW-T${off}`);
  }

  if (!chain) {
    // S2: the daily check fails today at 07:45; the window is the day since the last good check
    const lastDay = lastDaily;
    const w = [
      { id: 'S2-W1', owner: 'priya', project: 'STAB', method: 'M-RPA-117', samples: ['STD-L117-2406-21'], from: '09:15' },
      { id: 'S2-W2', owner: 'maya', project: 'PD', method: 'M-HCP-204', samples: ['BUF-HCP-2406-07'], from: '10:30' },
      { id: 'S2-W3', owner: 'daniel', project: 'REL', method: 'M-RPA-117', samples: ['STD-L117-2406-22'], from: '13:00' },
      { id: 'S2-W4', owner: 'aiko', project: 'PD', method: 'M-SEC-204', samples: ['BUF-SEC-2406-03'], from: '15:00' },
    ];
    w.forEach((x) => book({ ...x, inst: 'BAL-1', day: lastDay, minutes: 30, setPoints: { accuracy_100g: x.method === 'M-RPA-117' ? 0.025 : 5 } }));
  } else {
    // S5: fourteen weighings between the last good 10 g check and the lock
    const bw: [string, number, string, string, string, string, string[], number][] = [
      ['BW01', -30, '09:00', 'priya', 'STAB', 'M-RPA-117', ['STB-L117-2312-STD-01'], 0.025],
      ['BW02', -24, '09:00', 'daniel', 'REL', 'M-RPA-117', ['REL-L117-2406-STD-02'], 0.025],
      ['BW03', -17, '09:00', 'priya', 'STAB', 'M-RPA-117', ['STB-L117-2312-STD-03'], 0.025],
      ['BW04', -10, '09:00', 'lukas', 'TT', 'M-RPA-117', ['TT204-CMO1-STD-04'], 0.025],
      ['BW05', -3, '09:00', 'daniel', 'REL', 'M-RPA-117', ['REL-L117-2406-STD-05'], 0.025],
      ['BW06', -35, '10:30', 'maya', 'PD', 'M-HCP-204', ['PD204-PC-BUF-06'], 5],
      ['BW07', -22, '10:30', 'aiko', 'PD', 'M-HCP-204', ['PD204-PC-BUF-07'], 5],
      ['BW08', -13, '10:30', 'maya', 'PD', 'M-HCP-204', ['PD204-PC-BUF-08'], 5],
      ['BW09', -6, '10:30', 'aiko', 'PD', 'M-HCP-204', ['PD204-PC-BUF-09'], 5],
      ['BW10', -19, '10:00', 'aiko', 'PD', 'M-POT-204', ['PD204-PC-U09-S01'], 2],
      ['BW11', -11, '10:00', 'aiko', 'PD', 'M-POT-204', ['PD204-PC-U09-S02'], 2],
      ['BW12', -4, '14:00', 'maya', 'PD', 'M-POT-204', ['PD204-PC-U09-S03'], 2],
      ['BW13', -26, '09:00', 'daniel', 'REL', 'M-REF-204', ['REL-DS204-2406-REF'], 1],
      ['BW14', -8, '09:30', 'lukas', 'TT', 'M-REF-204', ['TT204-CMO1-REF-01'], 1],
    ];
    for (const [id, off, from, owner, project, method, samples, load] of bw) {
      bookW(off, { id, inst: 'BAL-1', owner, project, method, samples, from, minutes: 30, setPoints: { accuracy_10g: load } });
    }
    // 10 g daily check with W-010: valid up to the last good one, then every working day until T-2 (questioned)
    const firstQuestioned = clock.weekdayOnOrAfter(T - 36);
    const lastGood = clock.prevWeekday(firstQuestioned);
    const lastQuestioned = clock.weekdayOnOrBefore(T - 2);
    const d10 = (d: number, questioned: boolean) => {
      const reading = round(-0.08 + 0.2 * rng.float(), 2);
      const e = ev({ id: `EV-BAL1-D10-T${dayOff(d)}`, inst: 'BAL-1', kind: 'check', code: 'BAL-DAILY', day: d, at: '07:50', covers: [{ parameterKey: 'accuracy_10g', points: [10] }],
        results: [], note: `10 g check weight W-010: reading ${reading >= 0 ? '+' : ''}${reading.toFixed(2)} mg, limit ±0.20 mg.` });
      chainMeta[e.id] = { subject: 'BAL-1', usedReferenceIds: ['W-010'], independent: false, state: questioned ? 'questioned' : 'valid' };
    };
    d10(lastGood, false);
    for (let d = firstQuestioned; d <= lastQuestioned; d = clock.nextWeekday(d)) d10(d, true);
    chainMeta['EV-BAL1-C1'] = { subject: 'BAL-1', usedReferenceIds: ['PROV-WSET-77'], independent: true, state: 'valid' };

    // W-010: calibration a year ago, comparison with the QA reference, and the certificate that arrived today (pending)
    const w0 = (id: string, kind: 'calibration' | 'check', day: number, at: string, err: number, refs: string[], code?: string) => {
      const e = ev({ id, inst: 'W-010', kind, code, day, at, covers: [{ parameterKey: 'mass_10g', points: [10] }], results: [{ parameterKey: 'mass_10g', point: 10, asFoundError: err, ...(kind === 'calibration' ? { asLeftError: err } : {}) }],
        certificateRef: kind === 'calibration' ? 'SAMPLE-CERT-PROV-MASS-1-0452' : undefined });
      chainMeta[e.id] = { subject: 'W-010', usedReferenceIds: refs, independent: true, state: 'valid' };
    };
    w0('EV-W010-C1', 'calibration', clock.workDay(-362), '08:00', 0.02, ['PROV-MASS-1']);
    w0('EV-W010-IC1', 'check', clock.workDay(-37), '11:00', 0.03, ['REF-10'], 'WT-INTERCOMP');
    w0('ev-w010-ic-79', 'check', clock.workDay(-79), '11:00', 0.02, ['REF-10'], 'WT-INTERCOMP');
    // the new certificate: as-found measured T-2 14:00, recorded T 09:15; the user records it, its values travel as data
    ev({ id: 'ev-w010-cert-pending', inst: 'W-010', kind: 'calibration', day: T - 2, at: '14:00', outcome: 'pass', covers: [], results: [],
      certificateRef: 'SAMPLE-CERT-PROV-MASS-1-0731',
      note: JSON.stringify({ certificate: [{ parameterKey: 'mass_10g', point: 10, asFoundError: 0.18, asLeftError: 0.01 }] }) });
  }

  // pipette monthly checks (identical in both scenarios) and what they were made with
  const pip = (inst: string, key: string, nominal: number, off: number, err: number, at = '10:00', id?: string) => {
    const day = clock.workDay(off);
    const e = checkRecord(inst, 'PIP-MONTH', day, at, [{ parameterKey: key, point: nominal, asFoundError: err }], id ?? `EV-${inst.replace('PIP-', 'P')}-M-${-off}`);
    if (chain) chainMeta[e.id] = { subject: inst, usedReferenceIds: ['BAL-1'], independent: false, state: off === -12 && inst === 'PIP-1000' || off === -31 || off === -20 ? 'questioned' : 'valid' };
  };
  pip('PIP-1000', 'volume_1000ul', 1000, -72, -0.20); pip('PIP-1000', 'volume_1000ul', 1000, -42, -0.25); pip('PIP-1000', 'volume_1000ul', 1000, -12, -0.31);
  pip('PIP-200', 'volume_200ul', 200, -62, -0.25); pip('PIP-200', 'volume_200ul', 200, -31, -0.45);
  pip('PIP-10', 'volume_10ul', 10, -50, -0.5); pip('PIP-10', 'volume_10ul', 10, -20, -0.9);
  calibration('PIP-1000', clock.workDay(-70), 'ev-pip-1000-cal-70');
  calibration('PIP-200', clock.workDay(-95), 'ev-pip-200-cal-95', { 'volume_200ul@200': [-0.3, -0.1] });
  if (chain) {
    const e = ev({ id: 'EV-P10-S-12', inst: 'PIP-10', kind: 'calibration', day: clock.workDay(-12), at: '13:00', covers: [{ parameterKey: 'volume_10ul', points: [10] }],
      results: [{ parameterKey: 'volume_10ul', point: 10, asFoundError: -0.4, asLeftError: -0.1 }], certificateRef: 'SAMPLE-SERVICE-EPS-BAL-9-0183', note: 'Manufacturer on-site service, own reference balance.' });
    chainMeta[e.id] = { subject: 'PIP-10', usedReferenceIds: ['EPS-BAL-9'], independent: true, state: 'valid' };
    calibration('PIP-10', clock.workDay(-194), 'ev-pip-10-cal-194');
  } else {
    calibration('PIP-10', clock.workDay(-100), 'ev-pip-10-cal-100');
    calibration('PIP-10', clock.workDay(-282), 'ev-pip-10-cal-282');
  }
  calibration('PIP-1000', clock.workDay(-252), 'ev-pip-1000-cal-252');
  calibration('PIP-200', clock.workDay(-277), 'ev-pip-200-cal-277');

  const qpcrSamples = (n: number) => [`REL-DS204-2406-Q${pad(n)}`];
  // PIP-10 (same in both): five qPCR runs between the monthly check of T-50 and the service of T-12
  [[-47, 'lukas', 'TT'], [-40, 'aiko', 'PD'], [-33, 'lukas', 'TT'], [-26, 'aiko', 'PD'], [-19, 'aiko', 'PD']].forEach(([off, owner, project], i) =>
    bookW(off as number, { id: `P10-${pad(i + 1)}`, inst: 'PIP-10', owner: owner as string, project: project as string, method: 'M-QPCR-204', samples: qpcrSamples(i + 1), from: '12:00', minutes: 180 }));

  if (!chain) {
    // S3: the monthly check of PIP-200 fails today; 12 runs since the last pass of T-31
    const hcp = [-28, -25, -21, -18, -14, -9, -4];
    const qp = [-26, -19, -12, -7, -2];
    hcp.forEach((off, i) => bookW(off, { id: `P200-HCP-${pad(i + 1)}`, inst: 'PIP-200', owner: i % 2 ? 'aiko' : 'maya', project: 'PD', method: 'M-HCP-204', samples: [`PD204-PC-U07-H${pad(i + 1)}`], from: '11:00', minutes: 300, setPoints: { volume_200ul: 200 } }));
    qp.forEach((off, i) => bookW(off, { id: `P200-QPCR-${pad(i + 1)}`, inst: 'PIP-200', owner: [ 'lukas', 'aiko', 'aiko', 'lukas', 'aiko'][i], project: ['TT', 'PD', 'PD', 'TT', 'PD'][i], method: 'M-QPCR-204', samples: qpcrSamples(10 + i), from: '11:30', minutes: 180, setPoints: { volume_200ul: 200 } }));
  } else {
    // S5: twenty bookings since the last good check of T-62
    const rpa: [string, number, string, string, string][] = [
      ['P01', -58, 'priya', 'STAB', 'STB-L117-2312-25C60-M09-01'], ['P02', -44, 'daniel', 'REL', 'REL-L117-2406-020'], ['P03', -33, 'priya', 'STAB', 'STB-L117-2312-40C75-M09-01'],
      ['P04', -19, 'lukas', 'TT', 'TT204-CMO1-PV-13'], ['P05', -9, 'priya', 'STAB', 'STB-L117-2312-5C-M09-01'], ['P06', -2, 'daniel', 'REL', 'REL-L117-2406-021'],
    ];
    rpa.forEach(([id, off, owner, project, sample]) => bookW(off, { id, inst: 'PIP-200', owner, project, method: 'M-RPA-117', samples: [sample], from: '11:00', minutes: 60, setPoints: { volume_200ul: 200 } }));
    [-60, -52, -45, -38, -27, -14, -6].forEach((off, i) => bookW(off, { id: `P200-HCP-${pad(i + 1)}`, inst: 'PIP-200', owner: i % 2 ? 'aiko' : 'maya', project: 'PD', method: 'M-HCP-204', samples: [`PD204-PC-U07-H${pad(i + 1)}`], from: '12:00', minutes: 300, setPoints: { volume_200ul: 200 } }));
    [[-55, 'lukas', 'TT'], [-41, 'lukas', 'TT'], [-29, 'aiko', 'PD'], [-16, 'aiko', 'PD'], [-5, 'aiko', 'PD']].forEach(([off, owner, project], i) =>
      bookW(off as number, { id: `P200-QPCR-${pad(i + 1)}`, inst: 'PIP-200', owner: owner as string, project: project as string, method: 'M-QPCR-204', samples: qpcrSamples(10 + i), from: '11:30', minutes: 180, setPoints: { volume_200ul: 200 } }));
    [-48, -21].forEach((off, i) => bookW(off, { id: `P200-POT-${pad(i + 1)}`, inst: 'PIP-200', owner: 'maya', project: 'PD', method: 'M-POT-204', samples: [`PD204-PC-U09-P${pad(i + 1)}`], from: '11:00', minutes: 120, setPoints: { volume_200ul: 200 } }));
  }
  // PIP-1000: eight pipetting sessions
  [-150, -120, -95, -75, -52, -33, -15, -4].forEach((off, i) => bookW(off, { id: `P1000-${pad(i + 1)}`, inst: 'PIP-1000', owner: i % 2 ? 'aiko' : 'maya', project: 'PD', method: i % 2 ? 'M-POT-204' : 'M-HCP-204',
    samples: [`PD204-PC-U09-P1K${pad(i + 1)}`], from: '11:00', minutes: 120, setPoints: i % 2 ? { volume_1000ul: 1000 } : { volume_100ul: 100 } }));

  // =====================================================================
  // Other instruments: calibration history, checks, bookings
  // =====================================================================
  // BAL-2: overdue by 12 days, last bookings before the due date
  calibration('BAL-2', clock.workDay(-377), 'ev-bal-2-cal-377', { 'accuracy_500g@500': [0.01, 0.0] });
  calibration('BAL-2', clock.workDay(-742), 'ev-bal-2-cal-742');
  [-170, -140, -105, -70, -40, -15].forEach((off, i) => bookW(off, { id: `BAL2-${pad(i + 1)}`, inst: 'BAL-2', owner: ['maya', 'aiko', 'daniel'][i % 3], project: ['PD', 'PD', 'REL'][i % 3], method: i % 2 ? 'M-HCP-204' : 'M-SEC-204',
    samples: [`BUF-2406-${pad(i + 1)}`], from: '08:30', minutes: 45, setPoints: { accuracy_500g: 5 } }));
  for (let off = -60; off <= -13; off += 7) {
    checkRecord('BAL-2', 'BAL-DAILY', clock.workDay(off), '07:45', [{ parameterKey: 'accuracy_500g', point: 500, asFoundError: round(-0.01 + 0.02 * rng.float(), 3) }], `ev-bal-2-daily-${-off}`);
  }

  // INC-CO2-1: a 72 h potency run that straddles the last mapping (S4)
  const co2Cal = clock.workDay(-140);
  calibration('INC-CO2-1', co2Cal, 'ev-inc-co2-1-cal-140');
  calibration('INC-CO2-1', clock.workDay(-505), 'ev-inc-co2-1-cal-505');
  book({ id: 'CO2-01', inst: 'INC-CO2-1', owner: 'maya', project: 'PD', method: 'M-POT-204', samples: ['PD204-PC-U09-S10'], day: clock.weekdayOnOrBefore(co2Cal - 1), from: '15:00', minutes: 4320 });
  [-176, -160, -118, -96, -70, -45, -21].forEach((off, i) => bookW(off, { id: `CO2-${pad(i + 2)}`, inst: 'INC-CO2-1', owner: i % 2 ? 'aiko' : 'maya', project: 'PD', method: 'M-POT-204', samples: [`PD204-PC-U09-S${pad(11 + i)}`], from: '15:00', minutes: 4320 }));
  for (let d = clock.weekdayOnOrBefore(T - 1), n = 0; n < 10; d = clock.prevWeekday(d), n++) {
    checkRecord('INC-CO2-1', 'INC-DAILY', d, '08:10', [{ parameterKey: 'co2_accuracy', point: 5.0, asFoundError: round(-0.2 + 0.4 * rng.float(), 2) }], `ev-inc-co2-1-daily-${clock.ymd(d)}`);
  }

  // PLATE-1, QPCR-1, PH-1, CENT-1
  calibration('PLATE-1', clock.workDay(-353), 'ev-plate-1-cal-353');
  calibration('PLATE-1', clock.workDay(-718), 'ev-plate-1-cal-718');
  for (const off of [-262, -171, -80]) {
    checkRecord('PLATE-1', 'PLATE-QTR', clock.workDay(off), '09:00', [{ parameterKey: 'absorbance_accuracy', point: 450, asFoundError: round(-0.004 + 0.008 * rng.float(), 3) }, { parameterKey: 'absorbance_accuracy', point: 490, asFoundError: round(-0.004 + 0.008 * rng.float(), 3) }], `ev-plate-1-qtr-${-off}`);
  }
  [-160, -128, -101, -77, -52, -30, -17, -6].forEach((off, i) => bookW(off, { id: `PLATE1-${pad(i + 1)}`, inst: 'PLATE-1', owner: ['maya', 'aiko'][i % 2], project: 'PD', method: i % 3 === 2 ? 'M-POT-204' : 'M-HCP-204',
    samples: [`PD204-PC-U09-PL${pad(i + 1)}`], from: '15:00', minutes: 45, setPoints: i % 3 === 2 ? { absorbance_accuracy: 490 } : { absorbance_accuracy: 450 } }));
  calibration('QPCR-1', clock.workDay(-90), 'ev-qpcr-1-cal-90', { 'block_temperature_accuracy@60': [0.15, 0.05], 'block_temperature_accuracy@95': [-0.2, -0.05] });
  calibration('QPCR-1', clock.workDay(-455), 'ev-qpcr-1-cal-455');
  [-130, -100, -72, -44, -23, -8].forEach((off, i) => bookW(off, { id: `QPCR1-${pad(i + 1)}`, inst: 'QPCR-1', owner: ['lukas', 'aiko'][i % 2], project: ['TT', 'PD'][i % 2], method: 'M-QPCR-204', samples: qpcrSamples(30 + i), from: '14:00', minutes: 180 }));
  calibration('PH-1', clock.workDay(-275), 'ev-ph-1-cal-275');
  calibration('PH-1', clock.workDay(-640), 'ev-ph-1-cal-640');
  for (let d = clock.weekdayOnOrBefore(T - 1), n = 0; n < 10; d = clock.prevWeekday(d), n++) {
    checkRecord('PH-1', 'PH-DAILY', d, '08:00', [{ parameterKey: 'buffer_verification', point: 4.01, asFoundError: round(-0.02 + 0.04 * rng.float(), 2) }, { parameterKey: 'buffer_verification', point: 7.0, asFoundError: round(-0.02 + 0.04 * rng.float(), 2) }], `ev-ph-1-daily-${clock.ymd(d)}`, 'Slope 98.6 %, offset within ±30 mV.');
  }
  [-140, -108, -80, -49, -26, -7].forEach((off, i) => bookW(off, { id: `PH1-${pad(i + 1)}`, inst: 'PH-1', owner: ['maya', 'aiko', 'daniel'][i % 3], project: ['PD', 'PD', 'REL'][i % 3], method: i % 2 ? 'M-HCP-204' : 'M-SEC-204', samples: [`BUF-2406-PH${pad(i + 1)}`], from: '09:00', minutes: 30, setPoints: { buffer_verification: 7.0 } }));
  calibration('CENT-1', clock.workDay(-245), 'ev-cent-1-cal-245');
  calibration('CENT-1', clock.workDay(-610), 'ev-cent-1-cal-610');
  [-120, -85, -50, -27, -12].forEach((off, i) => bookW(off, { id: `CENT1-${pad(i + 1)}`, inst: 'CENT-1', owner: ['maya', 'aiko', 'lukas'][i % 3], project: ['PD', 'PD', 'TT'][i % 3], method: null, samples: [`PD204-PC-U09-C${pad(i + 1)}`], from: '10:00', minutes: 60, setPoints: {} }));

  // =====================================================================
  // INC-ST-1 and the closed deviation DEV-001 (SAMPLE-LAB section 8)
  // =====================================================================
  const incDayLastGood = clock.weekdayOnOrBefore(T - 190);
  for (let d = incDayLastGood, n = 0; n < 4; d = clock.prevWeekday(d), n++) {
    checkRecord('INC-ST-1', 'INC-DAILY', d, '07:30', [{ parameterKey: 'temperature_mapping', point: null, asFoundError: round(-0.3 + 0.6 * rng.float(), 2) }], `ev-inc-st-1-daily-${clock.ymd(d)}`);
  }
  calibration('INC-ST-1', clock.workDay(-525), 'ev-inc-st-1-cal-525');
  const mapDay = clock.workDay(-160);
  const trigger = ev({
    id: 'ev-inc-st-1-map-160', inst: 'INC-ST-1', kind: 'calibration', day: mapDay, at: '09:00', outcome: 'fail', covers: [{ parameterKey: 'temperature_mapping', points: null }],
    results: [{ parameterKey: 'temperature_mapping', point: null, asFoundError: 1.3, asLeftError: 0.4 }], certificateRef: 'SAMPLE-CERT-INC-ST-1-160', recordedAfterDays: 2,
    note: 'Nine-point mapping, shelf 3 reads +1.3 °C against ±1.0 °C. Shelf adjusted and re-mapped inside limits.',
  });
  for (let d = clock.weekdayOnOrAfter(mapDay + 1), n = 0; n < 10; d = clock.nextWeekday(d), n++) {
    if (d >= T - 12) break;
    if (n % 3 === 0) checkRecord('INC-ST-1', 'INC-DAILY', d, '07:30', [{ parameterKey: 'temperature_mapping', point: null, asFoundError: round(-0.3 + 0.6 * rng.float(), 2) }], `ev-inc-st-1-daily-${clock.ymd(d)}`);
  }
  for (let d = clock.weekdayOnOrBefore(T - 1), n = 0; n < 8; d = clock.prevWeekday(d), n++) {
    checkRecord('INC-ST-1', 'INC-DAILY', d, '07:30', [{ parameterKey: 'temperature_mapping', point: null, asFoundError: round(-0.3 + 0.6 * rng.float(), 2) }], `ev-inc-st-1-daily-${clock.ymd(d)}`);
  }
  const devRows: [number, string, string, string, string][] = [
    [-186, 'M-ADA-204', 'maya', 'PD', 'PD204-PC-U07-A01'], [-181, 'M-HCP-204', 'aiko', 'PD', 'PD204-PC-U07-E01'], [-177, 'M-ADA-204', 'lukas', 'TT', 'TT204-CMO1-PV-A02'],
    [-173, 'M-ADA-204', 'maya', 'PD', 'PD204-PC-U07-A03'], [-169, 'M-HCP-204', 'aiko', 'PD', 'PD204-PC-U07-E02'], [-166, 'M-ADA-204', 'lukas', 'TT', 'TT204-CMO1-PV-A04'],
    [-164, 'M-ADA-204', 'maya', 'PD', 'PD204-PC-U07-A05'], [-162, 'M-ADA-204', 'aiko', 'PD', 'PD204-PC-U07-A06'],
  ];
  devRows.forEach(([off, method, owner, project, sample], i) => bookW(off, { id: `ST1-D${pad(i + 1)}`, inst: 'INC-ST-1', owner, project, method, samples: [sample], from: '13:00', minutes: method === 'M-HCP-204' ? 300 : 150, setPoints: { temperature_mapping: 37 } }));
  [-140, -118, -90, -33].forEach((off, i) => bookW(off, { id: `ST1-${pad(i + 1)}`, inst: 'INC-ST-1', owner: i % 2 ? 'aiko' : 'maya', project: 'PD', method: i % 2 ? 'M-ADA-204' : 'M-HCP-204', samples: [`PD204-PC-U08-E${pad(i + 1)}`], from: '13:00', minutes: 150, setPoints: { temperature_mapping: 37 } }));

  // resolve same-instrument overlaps after weekend moves (HPLC-3 is laid out by hand and never collides)
  const byInst = new Map<string, Booking[]>();
  for (const b of bookings) if (b.status !== 'cancelled') (byInst.get(b.instrumentId) ?? byInst.set(b.instrumentId, []).get(b.instrumentId)!).push(b);
  for (const [inst, list] of byInst) {
    if (inst === 'HPLC-3') continue;
    list.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.id < b.id ? -1 : 1));
    let cursor = -Infinity;
    for (const b of list) {
      const s = Date.parse(b.start), e = Date.parse(b.end);
      if (s < cursor) {
        const shift = cursor - s;
        b.start = new Date(s + shift).toISOString().replace('Z', b.start.slice(-6));
        b.end = new Date(e + shift).toISOString().replace('Z', b.end.slice(-6));
      }
      cursor = Date.parse(b.end) + 15 * 60_000;
    }
  }

  // DEV-001 from the real engine: verdicts are computed, never typed in
  const incSpec = instruments.find((i) => i.id === 'INC-ST-1')!;
  const incEvidence = evidence.filter((e) => e.instrumentId === 'INC-ST-1');
  const assessedAt = clock.iso(clock.workDay(-159), hm('10:00'));
  const raw = assessImpact({ instrument: incSpec, trigger, evidence: incEvidence, bookings: bookings.filter((b) => b.instrumentId === 'INC-ST-1'), methods, assessedAt });
  const assessment: StoredAssessment = { ...raw, id: 'asm-dev-001', labId: S };
  const affected = raw.runs.filter((r) => r.verdict === 'affected');
  const justification = 'Shelf 3 error +1.3 °C. The plate sat on shelf 1 (+0.2 °C at the same mapping), so the incubation stayed inside ±1.0 °C.';
  const decide = (i: number): Pick<DeviationRun, 'disposition' | 'justification'> =>
    i < 3 ? { disposition: 'accept', justification } : i < 5 ? { disposition: 'retest', justification: '' } : { disposition: 'discard', justification: '' };
  let k = -1;
  const devRuns: DeviationRun[] = raw.runs.map((r) => {
    const a = r.verdict === 'affected' ? decide(++k) : { disposition: null, justification: '' as string };
    return {
      bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey,
      disposition: a.disposition as DeviationRun['disposition'], justification: a.justification,
      decidedBy: null, decidedAt: a.disposition ? clock.iso(clock.workDay(-155 + (k % 3)), hm('11:00')) : null, rowVersion: 1,
    };
  });
  void affected;
  const dev001: Deviation = {
    id: 'dev-001', labId: S, number: 'DEV-001', instrumentId: 'INC-ST-1', triggerEventId: trigger.id, assessmentId: assessment.id, status: 'closed',
    openedBy: null, openedAt: clock.iso(clock.workDay(-159), hm('10:30')), closedAt: clock.iso(clock.workDay(-150), hm('16:00')), closedBy: null,
    runs: devRuns, artifacts: [], rowVersion: 1,
  };

  void std;
  evidence.sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt) || (a.id < b.id ? -1 : 1));
  bookings.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.id < b.id ? -1 : 1));

  return {
    scenario, today: clock.ymd(T), lab, people, projects, instruments, methods, bookings, evidence, assessments: [assessment], deviations: [dev001],
    guide: {
      hplc3: { instrumentId: 'HPLC-3', pendingEventId: 'ev-hplc3-visit-pending', visitAt, windowRunIds: runs.map((r) => r.id), historyRunCount: 91 },
      closedDeviationId: dev001.id,
      chain: chain ? { triggerInstrumentId: 'W-010', pendingEventId: 'ev-w010-cert-pending', measuredAt: clock.iso(T - 2, hm('14:00')), engineRunAt: clock.iso(T, hm('09:20')), meta: chainMeta } : null,
    },
  };
}
