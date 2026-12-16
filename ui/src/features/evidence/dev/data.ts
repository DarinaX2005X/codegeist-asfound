// Development only: SAMPLE-LAB section 7 (HPLC-3) as domain records, relative to T = today in the lab zone, the way
// the sample generator (01.5) seeds it: ids R00..R15, H01..H10, F01, people jordan..lukas, the pending visit with its
// certificate in `note`. Lets the screens run under `vite dev` before the resolvers land. Never in the production build.
import type { Booking, EvidenceEvent, Method } from '@domain/impact';
import type { CheckDefinition, Instrument } from '@domain/types';
import { fromLocal } from '../time';

export const TZ = 'America/New_York';
const LAB = 'sample' as const;

const todayLocal = () => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return p; // YYYY-MM-DD
};
export const T = todayLocal();
export const at = (offset: number, hm: string) => {
  const d = new Date(`${T}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return fromLocal(`${d.toISOString().slice(0, 10)} ${hm}`, TZ)!;
};

const ALL = [
  { parameterKey: 'column_oven_temp', points: null },
  { parameterKey: 'flow_accuracy', points: null },
  { parameterKey: 'wavelength_accuracy', points: null },
];

export const checks: CheckDefinition[] = [
  { code: 'SST', name: 'System suitability', covers: [{ parameterKey: 'flow_accuracy', points: null }], frequency: 'run' },
  { code: 'OVEN-WK', name: 'Weekly oven check', covers: [{ parameterKey: 'column_oven_temp', points: [40] }], frequency: 'weekly' },
];

export const instrument: Instrument = {
  id: 'HPLC-3', labId: LAB, name: 'HPLC-3', model: 'Agilent 1260 Infinity II LC', serial: 'DEAAB04417', location: 'Analytical lab, bench 3',
  kind: 'hplc', status: 'in_service', lockReason: null, lockedByDeviationId: null, calibrationIntervalDays: 183,
  calibrationDue: T, maintenanceDue: null, assetsObjectKey: null, rowVersion: 1, checks,
  parameters: [
    { key: 'column_oven_temp', label: 'Column oven temperature', unit: '°C', points: [25, 40, 60], acceptanceLimit: 1.0 },
    { key: 'flow_accuracy', label: 'Flow accuracy', unit: '%', setPointUnit: 'mL/min', points: [0.2, 1.0, 2.0], acceptanceLimit: 2.0 },
    { key: 'wavelength_accuracy', label: 'Wavelength accuracy', unit: 'nm', points: [254, 280], acceptanceLimit: 2.0 },
  ],
};

const req = (oven: number | null, ovenTol: number | 'not_used', flow: number, wl: number) => [
  { parameterKey: 'column_oven_temp', instrumentIds: null, setPoint: oven, tolerance: ovenTol },
  { parameterKey: 'flow_accuracy', instrumentIds: null, setPoint: flow, tolerance: 2.0 },
  { parameterKey: 'wavelength_accuracy', instrumentIds: null, setPoint: wl, tolerance: 2.0 },
];
export const methods: Method[] = [
  { id: 'M-SEC-204', labId: LAB, name: 'SEC-HPLC aggregates, mAb-204', requirements: req(25, 2.0, 0.5, 280) },
  { id: 'M-RPA-117', labId: LAB, name: 'RP-HPLC assay and related substances, API-117', requirements: req(40, 1.0, 1.0, 254) },
  { id: 'M-RPP-204', labId: LAB, name: 'RP-HPLC purity, mAb-204 reduced', requirements: req(40, 2.0, 0.8, 214) },
  { id: 'M-PEP-204', labId: LAB, name: 'Peptide map, mAb-204', requirements: req(60, 1.0, 0.3, 214) },
  { id: 'M-BNOH-301', labId: LAB, name: 'Benzyl alcohol content, formulation buffer', requirements: req(null, 'not_used', 1.0, 258) },
];

export const people = [
  { id: 'jordan', name: 'Jordan Ellis', role: 'manager' as const },
  { id: 'sofia', name: 'Sofia Marchetti', role: 'qa' as const },
  { id: 'priya', name: 'Priya Raman', role: 'analyst' as const },
  { id: 'daniel', name: 'Daniel Reyes', role: 'analyst' as const },
  { id: 'maya', name: 'Maya Okafor', role: 'analyst' as const },
  { id: 'aiko', name: 'Aiko Tanaka', role: 'analyst' as const },
  { id: 'lukas', name: 'Lukas Hoffmann', role: 'analyst' as const },
];
export const projects = [
  { key: 'STAB', name: 'API-117 stability study' },
  { key: 'REL', name: 'QC release testing' },
  { key: 'PD', name: 'mAb-204 process development' },
  { key: 'TT', name: 'Tech transfer to the contract manufacturer' },
];

const series = (prefix: string, from: number, to: number, pad = 2) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(pad, '0')}`);

const methodById = new Map(methods.map((m) => [m.id, m]));
function run(id: string, day: number, from: string, to: string, ownerId: string, projectKey: string, methodId: string, samples: string[], extra: Partial<Booking> = {}): Booking {
  const m = methodById.get(methodId)!;
  const setPoints = Object.fromEntries(m.requirements.map((r) => [r.parameterKey, r.setPoint]));
  return {
    id, labId: LAB, instrumentId: 'HPLC-3', ownerId, projectKey, methodId, samples, setPoints,
    start: at(day, from), end: at(day, to), status: day < 0 ? 'completed' : 'booked', source: 'sample', ...extra,
  };
}

const window14: Booking[] = [
  run('R00', -6, '17:00', '19:00', 'aiko', 'PD', 'M-PEP-204', series('PD204-PC-U08-S', 3, 4), { status: 'cancelled' }),
  run('R01', -9, '13:00', '17:30', 'priya', 'STAB', 'M-RPA-117', series('STB-L117-2312-25C60-M06-', 1, 6)),
  run('R02', -8, '08:30', '13:00', 'daniel', 'REL', 'M-SEC-204', series('REL-DS204-2406-', 1, 4, 3)),
  run('R03', -8, '13:30', '19:00', 'maya', 'PD', 'M-RPP-204', series('PD204-PC-U07-S', 1, 4)),
  run('R04', -7, '08:00', '14:30', 'priya', 'STAB', 'M-RPA-117', series('STB-L117-2312-40C75-M06-', 1, 6)),
  run('R05', -7, '15:00', '18:00', 'lukas', 'REL', 'M-BNOH-301', series('REL-L117-2406-', 11, 13, 3)),
  run('R06', -6, '08:30', '16:00', 'daniel', 'REL', 'M-RPA-117', series('REL-L117-2406-', 1, 6, 3)),
  run('R07', -5, '09:00', '14:00', 'aiko', 'PD', 'M-PEP-204', series('PD204-PC-U08-S', 1, 2)),
  run('R08', -5, '14:30', '19:30', 'priya', 'STAB', 'M-RPA-117', series('STB-L117-2312-5C-M06-', 1, 6)),
  run('R09', -4, '08:30', '13:30', 'daniel', 'REL', 'M-RPA-117', series('REL-L117-2406-', 7, 10, 3)),
  run('R10', -4, '14:00', '18:30', 'maya', 'PD', 'M-RPP-204', series('PD204-PC-U07-S', 5, 8)),
  run('R11', -3, '09:00', '15:00', 'lukas', 'TT', 'M-RPA-117', series('TT204-CMO1-PV-', 1, 6)),
  run('R12', -2, '08:30', '13:00', 'priya', 'STAB', 'M-RPA-117', series('STB-L117-2312-25C60-M09-', 1, 6)),
  run('R13', -2, '13:30', '17:30', 'lukas', 'TT', 'M-RPA-117', series('TT204-CMO1-PV-', 7, 12), { setPoints: {}, source: 'csv' }),
  run('R14', -1, '07:00', '09:30', 'daniel', 'REL', 'M-RPA-117', series('REL-L117-2406-', 14, 18, 3)),
  run('R15', -1, '14:00', '18:00', 'maya', 'PD', 'M-RPP-204', series('PD204-PC-U07-S', 9, 12)),
  run('F01', 1, '09:00', '13:00', 'priya', 'STAB', 'M-RPA-117', series('STB-L117-2312-25C60-M09-', 7, 12)),
];

const pepDays: [string, number, string, number][] = [
  ['H01', -170, 'aiko', 3], ['H02', -152, 'maya', 5], ['H03', -131, 'aiko', 7], ['H04', -118, 'maya', 9], ['H05', -97, 'aiko', 11],
  ['H06', -81, 'maya', 13], ['H07', -66, 'aiko', 15], ['H08', -49, 'maya', 17], ['H09', -33, 'aiko', 19], ['H10', -21, 'maya', 21],
];
const peptide: Booking[] = pepDays.map(([id, d, who, s]) => run(id, d, '09:00', '14:00', who, 'PD', 'M-PEP-204', series('PD204-PC-U08-S', s, s + 1)));

// 81 filler runs T-183..T-10: RPA 40 %, SEC 20 %, RPP 15 %, BNOH 15 %, none at 60 °C
const mix = ['M-RPA-117', 'M-SEC-204', 'M-RPA-117', 'M-RPP-204', 'M-RPA-117', 'M-BNOH-301', 'M-SEC-204', 'M-RPA-117', 'M-RPP-204', 'M-BNOH-301', 'M-RPA-117', 'M-SEC-204', 'M-RPA-117', 'M-RPP-204', 'M-BNOH-301', 'M-RPA-117', 'M-SEC-204', 'M-RPA-117', 'M-RPP-204', 'M-BNOH-301'];
const owner: Record<string, [string, string][]> = {
  'M-RPA-117': [['priya', 'STAB'], ['daniel', 'REL'], ['lukas', 'TT']],
  'M-SEC-204': [['daniel', 'REL'], ['maya', 'PD']],
  'M-RPP-204': [['maya', 'PD'], ['aiko', 'PD']],
  'M-BNOH-301': [['lukas', 'REL']],
};
const filler: Booking[] = [];
{
  const pep = new Set(pepDays.map((p) => p[1]));
  let n = 0;
  for (let d = -182; d <= -10 && n < 81; d++) {
    if (d % 7 === 0 || d % 7 === -1 || (d % 3 === 0 && d % 2 === 0)) continue;
    const m = mix[n % mix.length];
    const [who, proj] = owner[m][n % owner[m].length];
    const from = pep.has(d) ? '14:30' : '08:30';
    const to = pep.has(d) ? '18:30' : '13:30';
    filler.push(run(`H-${String(n + 1).padStart(3, '0')}`, d, from, to, who, proj, m, [`${proj}-${String(1000 + n)}-01`, `${proj}-${String(1000 + n)}-02`]));
    n++;
  }
}

export const bookings: Booking[] = [...filler, ...peptide, ...window14].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

const ovenChecks: EvidenceEvent[] = [];
for (let d = -9, k = 0; d >= -177; d -= 7, k++) {
  ovenChecks.push({
    id: `oven-wk${d}`, labId: LAB, instrumentId: 'HPLC-3', kind: 'check', checkCode: 'OVEN-WK', measuredAt: at(d, '11:30'), outcome: 'pass',
    covers: [{ parameterKey: 'column_oven_temp', points: [40] }], results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: [0.3, 0.2, 0.1, 0.3, 0.2][k % 5] }],
  });
}
const runDays = [...new Set(bookings.filter((b) => b.status !== 'cancelled' && Date.parse(b.start) < Date.now()).map((b) => b.start.slice(0, 10)))];
const sst: EvidenceEvent[] = runDays.map((dayIso) => ({
  id: `sst-${dayIso}`, labId: LAB, instrumentId: 'HPLC-3', kind: 'check', checkCode: 'SST', measuredAt: fromLocal(`${dayIso} 07:00`, TZ)!, outcome: 'pass',
  covers: [{ parameterKey: 'flow_accuracy', points: null }], results: [],
}));

export const certificate = [
  { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
  { parameterKey: 'column_oven_temp', point: 40, asFoundError: 1.4, asLeftError: 0.1 },
  { parameterKey: 'column_oven_temp', point: 60, asFoundError: 0.4, asLeftError: 0.1 },
  { parameterKey: 'flow_accuracy', point: 1.0, asFoundError: 0.3, asLeftError: 0.3 },
  { parameterKey: 'wavelength_accuracy', point: 254, asFoundError: 0.4, asLeftError: 0.4 },
];

type Ev = EvidenceEvent & { certificateRef?: string; note?: string };
const seeded: Ev[] = [
  {
    id: 'cal-183', labId: LAB, instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: at(-183, '10:00'), outcome: 'pass', covers: ALL, results: [
      { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
      { parameterKey: 'column_oven_temp', point: 40, asFoundError: 0.3, asLeftError: 0.1 },
      { parameterKey: 'column_oven_temp', point: 60, asFoundError: 0.2, asLeftError: 0.1 },
      { parameterKey: 'flow_accuracy', point: 1.0, asFoundError: 0.4 },
    ],
  },
  ...ovenChecks,
  ...sst,
  {
    id: 'ev-hplc3-visit-pending', labId: LAB, instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: at(-1, '10:00'), outcome: 'pass', covers: [], results: [],
    certificateRef: 'AGL-CS-2026-121044', note: JSON.stringify({ certificate }),
  },
];
export const evidence: Ev[] = seeded.sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
