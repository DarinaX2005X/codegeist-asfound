// SAMPLE-LAB.md section 7: HPLC-3 column oven found +1.4 °C at 40 °C. T = 2026-12-14, lab time zone America/New_York.
// Shared by the engine tests and the judge path until the sample generator (01.5) exists; the generator must reproduce it.
import type { Booking, EvidenceEvent, ImpactInput, Instrument, Method } from '../../../src/domain/impact';

export const T = Date.parse('2026-12-14T00:00:00-05:00');
export const at = (dayOffset: number, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(T + dayOffset * 86400e3 + (h * 60 + m) * 60e3).toISOString();
};

export const instrument: Instrument = {
  id: 'HPLC-3', labId: 'sample', name: 'HPLC-3',
  parameters: [
    { key: 'column_oven_temp', label: 'Column oven temperature', unit: '°C', points: [25, 40, 60], acceptanceLimit: 1.0 },
    { key: 'flow_accuracy', label: 'Flow accuracy', unit: '%', setPointUnit: 'mL/min', points: [0.2, 1.0, 2.0], acceptanceLimit: 2.0 },
    { key: 'wavelength_accuracy', label: 'Wavelength accuracy', unit: 'nm', points: [254, 280], acceptanceLimit: 2.0 },
  ],
};

const hplc = (oven: number | null, ovenTol: number | 'not_used', flow: number, wl: number) => [
  { parameterKey: 'column_oven_temp', instrumentIds: null, setPoint: oven, tolerance: ovenTol },
  { parameterKey: 'flow_accuracy', instrumentIds: null, setPoint: flow, tolerance: 2.0 },
  { parameterKey: 'wavelength_accuracy', instrumentIds: null, setPoint: wl, tolerance: 2.0 },
];
export const methods: Method[] = [
  { id: 'M-SEC-204', labId: 'sample', name: 'SEC-HPLC aggregates, mAb-204', requirements: hplc(25, 2.0, 0.5, 280) },
  { id: 'M-RPA-117', labId: 'sample', name: 'RP-HPLC assay, API-117', requirements: hplc(40, 1.0, 1.0, 254) },
  { id: 'M-RPP-204', labId: 'sample', name: 'RP-HPLC purity, mAb-204', requirements: hplc(40, 2.0, 0.8, 214) },
  { id: 'M-PEP-204', labId: 'sample', name: 'Peptide map, mAb-204', requirements: hplc(60, 1.0, 0.3, 214) },
  { id: 'M-BNOH-301', labId: 'sample', name: 'Benzyl alcohol content', requirements: hplc(null, 'not_used', 1.0, 258) },
];
const methodById = new Map(methods.map((m) => [m.id, m]));

const ALL = [
  { parameterKey: 'column_oven_temp', points: null },
  { parameterKey: 'flow_accuracy', points: null },
  { parameterKey: 'wavelength_accuracy', points: null },
];
export const evidence: EvidenceEvent[] = [
  { id: 'cal-183', labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: at(-183, '10:00'), outcome: 'pass', covers: ALL, results: [
    { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 40, asFoundError: 0.3, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 60, asFoundError: 0.2, asLeftError: 0.1 },
    { parameterKey: 'flow_accuracy', point: 1.0, asFoundError: 0.4 },
  ] },
  ...[-30, -23, -16, -9].map((d): EvidenceEvent => ({
    id: `oven-wk${d}`, labId: 'sample', instrumentId: 'HPLC-3', kind: 'check', checkCode: 'OVEN-WK', measuredAt: at(d, '11:30'), outcome: 'pass',
    covers: [{ parameterKey: 'column_oven_temp', points: [40] }], results: [{ parameterKey: 'column_oven_temp', point: 40, asFoundError: 0.3 }],
  })),
  ...[-8, -7, -6, -5, -4, -3, -2, -1].map((d): EvidenceEvent => ({
    id: `sst${d}`, labId: 'sample', instrumentId: 'HPLC-3', kind: 'check', checkCode: 'SST', measuredAt: at(d, '07:00'), outcome: 'pass',
    covers: [{ parameterKey: 'flow_accuracy', points: null }], results: [],
  })),
];

export const visit = (oven40: number, oven60 = 0.4): EvidenceEvent => ({
  id: 'cal-1', labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: at(-1, '10:00'), outcome: 'fail', covers: ALL, results: [
    { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 40, asFoundError: oven40, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 60, asFoundError: oven60, asLeftError: 0.1 },
    { parameterKey: 'flow_accuracy', point: 1.0, asFoundError: 0.3 },
    { parameterKey: 'wavelength_accuracy', point: 254, asFoundError: 0.4 },
  ],
});

const run = (id: string, day: number, from: string, to: string, ownerId: string, projectKey: string, methodId: string, extra: Partial<Booking> = {}): Booking => {
  const m = methodById.get(methodId)!;
  const setPoints = Object.fromEntries(m.requirements.map((r) => [r.parameterKey, r.setPoint]));
  return { id, labId: 'sample', instrumentId: 'HPLC-3', ownerId, projectKey, methodId, samples: [`${id}-S1`, `${id}-S2`], setPoints, start: at(day, from), end: at(day, to), status: 'completed', source: 'sample', ...extra };
};

export const bookings: Booking[] = [
  run('H-40', -40, '09:00', '14:00', 'aiko', 'PD', 'M-PEP-204'),
  run('H-30', -30, '09:00', '15:00', 'priya', 'STAB', 'M-RPA-117'),
  run('R00', -6, '17:00', '19:00', 'aiko', 'PD', 'M-PEP-204', { status: 'cancelled' }),
  run('R01', -9, '13:00', '17:30', 'priya', 'STAB', 'M-RPA-117'),
  run('R02', -8, '08:30', '13:00', 'daniel', 'REL', 'M-SEC-204'),
  run('R03', -8, '13:30', '19:00', 'maya', 'PD', 'M-RPP-204'),
  run('R04', -7, '08:00', '14:30', 'priya', 'STAB', 'M-RPA-117'),
  run('R05', -7, '15:00', '18:00', 'lukas', 'REL', 'M-BNOH-301'),
  run('R06', -6, '08:30', '16:00', 'daniel', 'REL', 'M-RPA-117'),
  run('R07', -5, '09:00', '14:00', 'aiko', 'PD', 'M-PEP-204'),
  run('R08', -5, '14:30', '19:30', 'priya', 'STAB', 'M-RPA-117'),
  run('R09', -4, '08:30', '13:30', 'daniel', 'REL', 'M-RPA-117'),
  run('R10', -4, '14:00', '18:30', 'maya', 'PD', 'M-RPP-204'),
  run('R11', -3, '09:00', '15:00', 'lukas', 'TT', 'M-RPA-117'),
  run('R12', -2, '08:30', '13:00', 'priya', 'STAB', 'M-RPA-117'),
  run('R13', -2, '13:30', '17:30', 'lukas', 'TT', 'M-RPA-117', { setPoints: {}, source: 'csv' }),
  run('R14', -1, '07:00', '09:30', 'daniel', 'REL', 'M-RPA-117'),
  run('R15', -1, '14:00', '18:00', 'maya', 'PD', 'M-RPP-204'),
  run('F01', 1, '09:00', '13:00', 'priya', 'STAB', 'M-RPA-117', { status: 'booked' }),
];

export const input = (over: Partial<ImpactInput> = {}): ImpactInput => ({
  instrument, trigger: visit(1.4), evidence, bookings, methods, assessedAt: at(0, '09:00'), ...over,
});
