// The sample lab, after .vibemachina/SAMPLE-LAB.md: one authoritative source for every scene
// in the kit. T (the day the sample lab was loaded) is Friday 11 Dec 2026; the kit's clock is
// T 09:40, a few minutes after the lab manager recorded the vendor certificate for HPLC-3.
import type { AsFound, Evidence, Method, Parameter, Run } from '../domain/triage';

export const NOW = '2026-12-11T09:40';
export const LAB = 'Northgate Biologics, QC and Analytical Development';

export type Health = 'in-tolerance' | 'due-soon' | 'overdue' | 'out-of-tolerance';

export interface Instrument {
  id: string;
  maker: string;
  model: string;
  location: string;
  health: Health;
  parameter: Parameter;
  evidence: Evidence[];
  calibrationDue: string;
  dueNote?: string;
  lockedSince?: string;
}

// ---------- HPLC-3, the main scenario ----------

export const ovenParam: Parameter = {
  key: 'oven', label: 'Column oven temperature at 40 °C', short: 'column oven', unit: '°C', limit: 1.0, tracedPoint: 40, points: [25, 40, 60], decimals: 1,
};
/** The sensitivity case from SAMPLE-LAB section 7: the 60 °C point fails too. */
export const hplc3AsFound60: Record<number, number> = { 25: 0.2, 40: 1.4, 60: 1.2 };

// the weekly check proves the 40 °C point only; system suitability proves no oven point at all
const wk = (id: string, at: string, error: number): Evidence => ({ id, at, kind: 'check', title: 'Weekly oven check', checkCode: 'OVEN-WK', covers: [40], error, pass: true, ref: `OVEN-WK ${at.slice(0, 10)}` });
const sst = (id: string, at: string): Evidence => ({ id, at, kind: 'check', title: 'System suitability', checkCode: 'SST', covers: [], error: 0, pass: true });

export const hplc3Evidence: Evidence[] = [
  { id: 'cal-0611', at: '2026-06-11T10:00', kind: 'calibration', title: 'Six-month calibration', covers: [25, 40, 60], error: 0.3, pass: true, ref: 'AGL-CS-2026-061127' },
  wk('wk-1104', '2026-11-04T11:30', 0.2),
  wk('wk-1111', '2026-11-11T11:30', 0.1),
  wk('wk-1118', '2026-11-18T11:30', 0.3),
  wk('wk-1125', '2026-11-25T11:30', 0.2),
  wk('wk-1202', '2026-12-02T11:30', 0.3),
  sst('sst-1203', '2026-12-03T08:10'), sst('sst-1204', '2026-12-04T07:40'), sst('sst-1205', '2026-12-05T08:05'),
  sst('sst-1206', '2026-12-06T08:30'), sst('sst-1207', '2026-12-07T08:00'), sst('sst-1208', '2026-12-08T08:30'),
  sst('sst-1209', '2026-12-09T08:00'), sst('sst-1210', '2026-12-10T06:40'),
  { id: 'cal-1210', at: '2026-12-10T10:00', kind: 'calibration', title: 'Six-month calibration, Agilent service', covers: [25, 40, 60], error: 1.4, pass: false, ref: 'AGL-CS-2026-121044' },
];
export const hplc3Failing = hplc3Evidence[hplc3Evidence.length - 1];
export const hplc3AsFound: AsFound = { 25: 0.2, 40: 1.4, 60: 0.4 };
export const lastCalibration = hplc3Evidence[0];

export const methods: Method[] = [
  { id: 'M-SEC-204', name: 'SEC-HPLC aggregates, mAb-204', setPoint: 25, tolerance: 2.0 },
  { id: 'M-RPA-117', name: 'RP-HPLC assay and related substances, API-117', setPoint: 40, tolerance: 1.0 },
  { id: 'M-RPP-204', name: 'RP-HPLC purity, mAb-204 reduced', setPoint: 40, tolerance: 2.0 },
  { id: 'M-PEP-204', name: 'Peptide map, mAb-204', setPoint: 60, tolerance: 1.0 },
  { id: 'M-BNOH-301', name: 'Benzyl alcohol content, formulation buffer', setPoint: null, tolerance: 0 },
];

export const people: Record<string, string> = {
  'Priya Raman': 'Stability analyst',
  'Daniel Reyes': 'QC release analyst',
  'Maya Okafor': 'Process development',
  'Aiko Tanaka': 'Process development',
  'Lukas Hoffmann': 'Tech transfer and release',
  'Jordan Ellis': 'Lab manager',
};

export const projects: Record<string, string> = {
  STAB: 'API-117 stability study',
  REL: 'QC release testing',
  PD: 'mAb-204 process development',
  TT: 'Tech transfer to CMO',
};

const ids = (prefix: string, from: number, to: number, pad = 2) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(pad, '0')}`);
const r = (id: string, day: string, s: string, e: string, person: string, project: string, methodId: string, samples: string[], setPointUnknown?: boolean): Run =>
  ({ id, start: `${day}T${s}`, end: `${day}T${e}`, person, project, methodId, samples, setPointUnknown });

export const hplc3Runs: Run[] = [
  // the 10 peptide-map history runs of SAMPLE-LAB section 7 (60 °C, H01 to H10); only these run at 60 °C before the window
  r('H01', '2026-06-24', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 3, 4)),
  r('H02', '2026-07-12', '09:00', '14:00', 'Maya Okafor', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 5, 6)),
  r('H03', '2026-08-02', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 7, 8)),
  r('H04', '2026-08-15', '09:00', '14:00', 'Maya Okafor', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 9, 10)),
  r('H05', '2026-09-05', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 11, 12)),
  r('H06', '2026-09-21', '09:00', '14:00', 'Maya Okafor', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 13, 14)),
  r('H07', '2026-10-06', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 15, 16)),
  r('H08', '2026-10-23', '09:00', '14:00', 'Maya Okafor', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 17, 18)),
  r('H09', '2026-11-08', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 19, 20)),
  r('H10', '2026-11-20', '09:00', '14:00', 'Maya Okafor', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 21, 22)),
  // a few of the other history runs (the generator seeds 81 of them); not in question
  r('H-1112', '2026-11-12', '08:30', '14:00', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-25C60-M03-', 1, 6)),
  r('H-1113', '2026-11-13', '09:00', '12:30', 'Daniel Reyes', 'REL', 'M-SEC-204', ids('REL-DS204-2405-', 1, 4, 3)),
  r('H-1116', '2026-11-16', '08:30', '15:30', 'Daniel Reyes', 'REL', 'M-RPA-117', ids('REL-L117-2405-', 1, 6, 3)),
  r('H-1117', '2026-11-17', '13:00', '16:00', 'Lukas Hoffmann', 'REL', 'M-BNOH-301', ids('REL-L117-2405-', 11, 13, 3)),
  r('H-1119', '2026-11-19', '09:00', '13:30', 'Maya Okafor', 'PD', 'M-RPP-204', ids('PD204-PC-U06-S', 1, 4)),
  r('H-1120', '2026-11-20', '14:30', '19:00', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-40C75-M03-', 1, 6)),
  r('H-1123', '2026-11-23', '09:00', '13:30', 'Aiko Tanaka', 'PD', 'M-RPP-204', ids('PD204-PC-U06-S', 5, 8)),
  r('H-1124', '2026-11-24', '08:00', '14:30', 'Daniel Reyes', 'REL', 'M-RPA-117', ids('REL-L117-2405-', 7, 12, 3)),
  r('H-1126', '2026-11-26', '09:30', '13:00', 'Maya Okafor', 'PD', 'M-SEC-204', ids('PD204-PC-U06-S', 7, 10)),
  r('H-1130', '2026-11-30', '08:30', '15:00', 'Lukas Hoffmann', 'TT', 'M-RPA-117', ids('TT204-CMO1-PQ-', 1, 6)),
  r('H-1201', '2026-12-01', '09:00', '13:00', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-5C-M03-', 1, 6)),
  // the 14 runs in the window: 2 Dec 11:30 to 10 Dec 10:00
  r('R01', '2026-12-02', '13:00', '17:30', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-25C60-M06-', 1, 6)),
  r('R02', '2026-12-03', '08:30', '13:00', 'Daniel Reyes', 'REL', 'M-SEC-204', ids('REL-DS204-2406-', 1, 4, 3)),
  r('R03', '2026-12-03', '13:30', '19:00', 'Maya Okafor', 'PD', 'M-RPP-204', ids('PD204-PC-U07-S', 1, 4)),
  r('R04', '2026-12-04', '08:00', '14:30', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-40C75-M06-', 1, 6)),
  r('R05', '2026-12-04', '15:00', '18:00', 'Lukas Hoffmann', 'REL', 'M-BNOH-301', ids('REL-L117-2406-', 11, 13, 3)),
  r('R06', '2026-12-05', '08:30', '16:00', 'Daniel Reyes', 'REL', 'M-RPA-117', ids('REL-L117-2406-', 1, 6, 3)),
  r('R07', '2026-12-06', '09:00', '14:00', 'Aiko Tanaka', 'PD', 'M-PEP-204', ids('PD204-PC-U08-S', 1, 2)),
  r('R08', '2026-12-06', '14:30', '19:30', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-5C-M06-', 1, 6)),
  r('R09', '2026-12-07', '08:30', '13:30', 'Daniel Reyes', 'REL', 'M-RPA-117', ids('REL-L117-2406-', 7, 10, 3)),
  r('R10', '2026-12-07', '14:00', '18:30', 'Maya Okafor', 'PD', 'M-RPP-204', ids('PD204-PC-U07-S', 5, 8)),
  r('R11', '2026-12-08', '09:00', '15:00', 'Lukas Hoffmann', 'TT', 'M-RPA-117', ids('TT204-CMO1-PV-', 1, 6)),
  r('R12', '2026-12-09', '08:30', '13:00', 'Priya Raman', 'STAB', 'M-RPA-117', ids('STB-L117-2312-25C60-M09-', 1, 6)),
  r('R13', '2026-12-09', '13:30', '17:30', 'Lukas Hoffmann', 'TT', 'M-RPA-117', ids('TT204-CMO1-PV-', 7, 12), true),
  r('R14', '2026-12-10', '07:00', '09:30', 'Daniel Reyes', 'REL', 'M-RPA-117', ids('REL-L117-2406-', 14, 18, 3)),
];

// ---------- the board ----------

const ev = (id: string, at: string, kind: Evidence['kind'], title: string, error: number, pass = true): Evidence =>
  ({ id, at, kind, title, covers: [0], error, pass });
const param = (key: string, label: string, short: string, unit: string, limit: number, tracedPoint: number, decimals: number): Parameter =>
  ({ key, label, short, unit, limit, tracedPoint, points: [tracedPoint], decimals });

export const instruments: Instrument[] = [
  {
    id: 'HPLC-3', maker: 'Agilent', model: '1260 Infinity II LC', location: 'Analytical lab, bench 3',
    health: 'out-of-tolerance', parameter: ovenParam, evidence: hplc3Evidence.filter((e) => e.covers.includes(40)),
    calibrationDue: '2027-06-10', lockedSince: NOW,
  },
  {
    id: 'HPLC-1', maker: 'Agilent', model: '1260 Infinity II LC', location: 'Analytical lab, bench 1',
    health: 'in-tolerance', calibrationDue: '2027-02-11', parameter: ovenParam,
    evidence: [ev('h1a', '2026-11-13T11:00', 'check', 'Weekly oven check', 0.3), ev('h1b', '2026-11-20T11:00', 'check', 'Weekly oven check', 0.4), ev('h1c', '2026-11-27T11:00', 'check', 'Weekly oven check', 0.2), ev('h1d', '2026-12-04T11:00', 'check', 'Weekly oven check', 0.3), ev('h1e', '2026-12-11T08:15', 'check', 'Weekly oven check', 0.4)],
  },
  {
    id: 'PIP-200', maker: 'Eppendorf', model: 'Research plus 20–200 µL', location: 'ELISA bench',
    health: 'due-soon', calibrationDue: '2027-03-08', dueNote: 'Monthly gravimetric check due today',
    parameter: param('vol', 'Systematic error at 200 µL', 'pipette volume', '%', 0.6, 200, 1),
    evidence: [ev('p2a', '2026-09-08T10:00', 'calibration', 'External calibration', -0.3), ev('p2b', '2026-10-09T14:00', 'check', 'Monthly check', -0.2), ev('p2c', '2026-11-10T14:00', 'check', 'Monthly check', -0.3)],
  },
  {
    id: 'BAL-2', maker: 'Mettler Toledo', model: 'MS4002TS precision balance', location: 'Media prep room',
    health: 'overdue', calibrationDue: '2026-11-29',
    parameter: param('mass', '500 g check weight', 'balance', 'g', 0.03, 500, 2),
    evidence: [ev('b2a', '2026-12-08T07:50', 'check', 'Daily check', 0.01), ev('b2b', '2026-12-09T07:48', 'check', 'Daily check', 0.01), ev('b2c', '2026-12-10T07:52', 'check', 'Daily check', 0.02)],
  },
  {
    id: 'PLATE-1', maker: 'Molecular Devices', model: 'SpectraMax iD5 reader', location: 'ELISA bench',
    health: 'due-soon', calibrationDue: '2026-12-23',
    parameter: param('abs', 'Absorbance at 450 nm', 'absorbance', 'OD', 0.01, 450, 3),
    evidence: [ev('pl1', '2026-09-14T09:00', 'check', 'Quarterly plate check', 0.004), ev('pl2', '2026-12-01T09:00', 'check', 'Quarterly plate check', 0.006)],
  },
  {
    id: 'INC-CO2-1', maker: 'Thermo Scientific', model: 'Heracell VIOS 160i', location: 'Cell culture room',
    health: 'in-tolerance', calibrationDue: '2027-07-24',
    parameter: param('temp', 'Chamber temperature at 37 °C', 'chamber', '°C', 1.0, 37, 1),
    evidence: [ev('c1', '2026-12-04T08:00', 'check', 'Daily reading', 0.2), ev('c2', '2026-12-07T08:00', 'check', 'Daily reading', 0.3), ev('c3', '2026-12-08T08:00', 'check', 'Daily reading', 0.2), ev('c4', '2026-12-09T08:00', 'check', 'Daily reading', 0.1), ev('c5', '2026-12-10T08:00', 'check', 'Daily reading', 0.2), ev('c6', '2026-12-11T08:00', 'check', 'Daily reading', 0.3)],
  },
];

// ---------- bookings on Friday 11 Dec (T) ----------

export interface Booking {
  id: string;
  instrument: string;
  start: string;
  end: string;
  person: string;
  method: string;
}

export const bookingDay = '2026-12-11';
export const bookings: Booking[] = [
  { id: 'B-301', instrument: 'HPLC-1', start: '2026-12-11T08:00', end: '2026-12-11T12:30', person: 'Daniel Reyes', method: 'RP-HPLC assay, API-117' },
  { id: 'B-302', instrument: 'HPLC-2', start: '2026-12-11T09:00', end: '2026-12-11T13:00', person: 'Maya Okafor', method: 'RP-HPLC purity, mAb-204' },
  { id: 'B-303', instrument: 'HPLC-2', start: '2026-12-11T14:00', end: '2026-12-11T19:00', person: 'Aiko Tanaka', method: 'Peptide map, mAb-204' },
  { id: 'B-304', instrument: 'HPLC-1', start: '2026-12-11T13:00', end: '2026-12-11T17:30', person: 'Priya Raman', method: 'RP-HPLC assay, API-117' },
];
export const attempt: Booking = { id: 'draft', instrument: 'HPLC-3', start: '2026-12-11T13:00', end: '2026-12-11T17:30', person: 'Priya Raman', method: 'RP-HPLC assay, API-117' };

// ---------- the reference chain: SAMPLE-LAB section 11, scenario S5 ----------
// Check weight W-010 (10 g, class E2) is found +0.18 mg at recalibration. These records are the
// view of the engine's chain result for the base case (section 11.3). When `@domain/chain` lands,
// ChainScreen takes this shape from it instead of from here; the kit computes none of these numbers.

export type ChainState = 'out-of-tolerance' | 'in-question' | 'affected' | 'cleared';

export interface ChainItem {
  id: string;
  title: string;
  state: ChainState;
  from?: string;            // start of its own window
  fromNote?: string;        // the evidence that starts it
  to?: string;              // end of the window (the lock, or a later independent check)
  closedNote?: string;      // set when a later independent check closed the window
  reason: string;
  runs?: { affected: number; cleared: number };
  locked?: boolean;
  action?: string;
}

export interface ChainLevel { name: string; items: ChainItem[] }

export const chainFound = { at: '2026-12-09T14:00', recorded: '2026-12-11T09:15', assessed: '2026-12-11T09:20' };

export const chain: ChainLevel[] = [
  {
    name: 'Reference standard',
    items: [
      {
        id: 'W-010', title: '10 g check weight, class E2, set CW-1', state: 'out-of-tolerance',
        from: '2026-11-04T11:00', fromNote: 'Intercomparison with REF-10, 4 Nov', to: '2026-12-09T14:00',
        reason: 'Found +0.18 mg at recalibration; class E2 allows ±0.05 mg. Quarantined until it is replaced',
        action: 'Request a replacement weight',
      },
    ],
  },
  {
    name: 'Instruments checked with it',
    items: [
      {
        id: 'BAL-1', title: 'Mettler Toledo XPR205', state: 'in-question', locked: true,
        from: '2026-11-04T07:50', fromNote: 'Daily 10 g check, 4 Nov', to: '2026-12-11T09:20',
        reason: 'Its daily 10 g checks used W-010, so each could hide up to 0.38 mg (its 0.20 mg limit plus the weight’s 0.18 mg), more than the ±0.10 mg calibration limit at 10 g',
        action: 'Record a 10 g check with another weight',
      },
    ],
  },
  {
    name: 'Pipettes checked on that balance',
    items: [
      {
        id: 'PIP-200', title: 'Eppendorf Research plus 20–200 µL', state: 'in-question', locked: true,
        from: '2026-10-10T10:00', fromNote: 'Monthly check, 10 Oct', to: '2026-12-11T09:20',
        reason: 'Its check of 10 Nov read −0.45 %; with BAL-1’s 0.38 mg on 200 mg it could be 0.64 %, outside ±0.6 %, so that check no longer counts',
        action: 'Record a PIP-200 check on another balance',
      },
      {
        id: 'PIP-10', title: 'Eppendorf Research plus 0.5–10 µL', state: 'cleared',
        from: '2026-10-22T10:00', fromNote: 'Monthly check, 22 Oct', to: '2026-11-29T13:00', closedNote: 'Service check, 29 Nov',
        reason: 'Its check of 21 Nov could be off by 4.7 %, but the manufacturer’s service on 29 Nov found −0.4 % on its own balance. That closes the window, assuming no step change',
      },
      {
        id: 'PIP-1000', title: 'Eppendorf Research plus 100–1000 µL', state: 'cleared',
        reason: 'Its check of 29 Nov read −0.31 %; adding BAL-1’s 0.04 % gives 0.35 %, still inside ±0.6 %, so the check stands',
      },
    ],
  },
  {
    name: 'Runs that relied on them',
    items: [
      {
        id: 'BAL-1 weighings', title: 'Weighings on BAL-1', state: 'affected',
        from: '2026-11-04T07:50', to: '2026-12-11T09:20', runs: { affected: 5, cleared: 9 },
        reason: 'Loads of 1 to 2 g allowing ±0.2 or ±0.25 mg are affected. Buffer salts allow ±1.0 mg, and 25 mg standards sit in the range the BAL-LOW check proves',
      },
      {
        id: 'PIP-200 runs', title: 'Pipetting with PIP-200', state: 'affected',
        from: '2026-10-10T10:00', to: '2026-12-11T09:20', runs: { affected: 6, cleared: 14 },
        reason: 'Standard dilutions allow ±0.5 %, less than 0.64 %. ELISA, qPCR and potency runs allow 1 to 2 %',
      },
      {
        id: 'PIP-10 runs', title: 'Pipetting with PIP-10', state: 'cleared',
        from: '2026-10-22T10:00', to: '2026-11-29T13:00', runs: { affected: 0, cleared: 5 },
        reason: 'qPCR additions in its window are covered by the later independent service check',
      },
    ],
  },
];

