// Fixtures for the deviation tests: the HPLC-3 scenario (SAMPLE-LAB 7, from tests/domain/fixtures/hplc3) and the reference
// chain S5 (SAMPLE-LAB 11) as store records. T = 2026-12-14, lab time zone America/New_York. "now" is T 09:20.
import { MemoryStore } from '../../src/store';
import type { Booking, EvidenceEvent, Instrument, Lab, Method, Person, Project } from '../../src/domain/types';
import type { Booking as EngineBooking, EvidenceEvent as EngineEvidence, Instrument as EngineInstrument, Method as EngineMethod, MethodRequirement } from '../../src/domain/impact';
import * as hplc3 from '../domain/fixtures/hplc3';

export const at = hplc3.at;
export const NOW = at(0, '09:20');

export const lab = (id: 'main' | 'sample' = 'sample', settings: Lab['settings'] = { reminderLeadDays: 14 }): Lab =>
  ({ id, name: id === 'sample' ? 'Northgate Biologics (sample)' : 'My lab', timeZone: 'America/New_York', isSample: id === 'sample', settings, rowVersion: 1 });

export const people: Person[] = [
  ['priya', 'Priya Raman'], ['daniel', 'Daniel Reyes'], ['maya', 'Maya Okafor'], ['aiko', 'Aiko Tanaka'], ['lukas', 'Lukas Hoffmann'], ['jordan', 'Jordan Ellis'],
].map(([id, name]) => ({ id, labId: 'sample', name, role: id === 'jordan' ? 'manager' : 'analyst', accountId: null, isSample: true }));

export const projects: Project[] = ['STAB', 'REL', 'PD', 'TT'].map((key) => ({ key, labId: 'sample', name: key, jiraProjectKey: null }));

export const full = (i: EngineInstrument, over: Partial<Instrument> = {}): Instrument => ({
  ...i, labId: 'sample', model: 'model', serial: 'S-1', location: 'QC lab', kind: 'other', status: 'in_service', lockReason: null, lockedByDeviationId: null,
  calibrationIntervalDays: 180, calibrationDue: '2027-06-01', maintenanceDue: null, assetsObjectKey: null, checks: [], rowVersion: 1, ...over,
});
export const fullBooking = (b: EngineBooking): Booking => ({ ...b, labId: 'sample', notes: '', displacedByDeviationId: null, createdByAccountId: null, rowVersion: 1 });
export const fullEvidence = (e: EngineEvidence & { usedReferenceIds?: string[] }): EvidenceEvent => ({ ...e, labId: 'sample', recordedAt: e.measuredAt, recordedByAccountId: null });
export const fullMethod = (m: EngineMethod): Method => ({ ...m, labId: 'sample', rowVersion: 1 });

export const HPLC3: Instrument = full(hplc3.instrument, {
  kind: 'hplc', name: 'HPLC-3',
  checks: [
    { code: 'OVEN-WK', name: 'Weekly column oven check', covers: [{ parameterKey: 'column_oven_temp', points: [40] }], frequency: 'weekly' },
    { code: 'SST', name: 'System suitability', covers: [{ parameterKey: 'flow_accuracy', points: null }], frequency: 'run' },
  ],
});

/** A store with the HPLC-3 scenario (no trigger recorded yet). */
export async function hplc3Store(opts: { settings?: Lab['settings'] } = {}) {
  const s = new MemoryStore();
  await s.upsertLab(lab('main', opts.settings ?? { reminderLeadDays: 14, jiraProjectKey: 'LABQ', jiraProjectId: '10300', serviceDeskId: '50', requestTypeId: '401', confluenceSpaceId: '7000' }));
  await s.upsertLab(lab('sample'));
  await s.insertPeople(people);
  await s.insertProjects(projects);
  await s.insertInstruments([HPLC3]);
  await s.insertMethods(hplc3.methods.map(fullMethod));
  await s.insertEvidence(hplc3.evidence.map(fullEvidence));
  await s.insertBookings(hplc3.bookings.map(fullBooking));
  return s;
}

/** The T-1 visit as an evidence.record payload. */
export const visitPayload = (oven40 = 1.4, oven60 = 0.4) => {
  const v = hplc3.visit(oven40, oven60);
  return { labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: v.measuredAt, covers: v.covers, results: v.results };
};

// ---------------- S5: check weight W-010 → BAL-1 → pipettes ----------------

const P = (key: string, unit: string, points: number[], limit: number, setPointUnit?: string) => ({ key, label: key.replace(/_/g, ' '), unit, points, acceptanceLimit: limit, ...(setPointUnit ? { setPointUnit } : {}) });
export const W010 = full({ id: 'W-010', labId: 'sample', name: 'W-010', parameters: [P('mass_10g', 'mg', [10], 0.05, 'g')] });
export const BAL1 = full({ id: 'BAL-1', labId: 'sample', name: 'BAL-1', parameters: [P('accuracy_200mg', 'mg', [0.2], 0.05, 'g'), P('accuracy_10g', 'mg', [10], 0.20, 'g'), P('accuracy_100g', 'mg', [100], 0.30, 'g')] }, { kind: 'balance' });
export const PIP1000 = full({ id: 'PIP-1000', labId: 'sample', name: 'PIP-1000', parameters: [P('volume_1000ul', '%', [1000], 0.6, 'uL')] }, { kind: 'pipette' });
export const PIP200 = full({ id: 'PIP-200', labId: 'sample', name: 'PIP-200', parameters: [P('volume_200ul', '%', [200], 0.6, 'uL')] }, { kind: 'pipette' });
export const PIP10 = full({ id: 'PIP-10', labId: 'sample', name: 'PIP-10', parameters: [P('volume_10ul', '%', [10], 1.2, 'uL')] }, { kind: 'pipette' });

const req = (parameterKey: string, setPoint: number | null, tolerance: number | 'not_used', instrumentIds: string[]): MethodRequirement => ({ parameterKey, setPoint, tolerance, instrumentIds });
export const s5Methods: EngineMethod[] = [
  { id: 'M-RPA-117', labId: 'sample', name: 'RP-HPLC assay, API-117', requirements: [req('accuracy_200mg', 0.025, 0.10, ['BAL-1']), req('accuracy_10g', null, 'not_used', ['BAL-1']), req('volume_200ul', 200, 0.5, ['PIP-200'])] },
  { id: 'M-HCP-204', labId: 'sample', name: 'HCP ELISA', requirements: [req('accuracy_10g', 5, 1.0, ['BAL-1']), req('volume_200ul', 200, 2.0, ['PIP-200'])] },
  { id: 'M-POT-204', labId: 'sample', name: 'Potency', requirements: [req('accuracy_10g', 2, 0.2, ['BAL-1']), req('volume_200ul', 200, 2.0, ['PIP-200'])] },
  { id: 'M-REF-204', labId: 'sample', name: 'Reference stock', requirements: [req('accuracy_10g', 1, 0.25, ['BAL-1'])] },
  { id: 'M-QPCR-204', labId: 'sample', name: 'qPCR', requirements: [req('volume_10ul', 10, 1.0, ['PIP-10']), req('volume_200ul', 200, 1.0, ['PIP-200'])] },
];

type Ev = EngineEvidence & { usedReferenceIds?: string[] };
const ev = (id: string, instrumentId: string, kind: 'calibration' | 'check', day: number, hhmm: string, key: string, point: number, err: number, refs: string[], extra: Partial<Ev> = {}): Ev => ({
  id, labId: 'sample', instrumentId, kind, measuredAt: at(day, hhmm), outcome: 'pass', covers: [{ parameterKey: key, points: [point] }],
  results: [{ parameterKey: key, point, asFoundError: err }], usedReferenceIds: refs, ...extra,
});

const READINGS = [0.12, -0.08, 0.05, 0.07, -0.04, 0.10, 0.06];
export const s5Evidence = (): Ev[] => [
  ev('EV-W010-C1', 'W-010', 'calibration', -362, '08:00', 'mass_10g', 10, 0.02, ['PROV-MASS-1']),
  ev('EV-W010-IC1', 'W-010', 'check', -37, '11:00', 'mass_10g', 10, 0.03, ['REF-10'], { checkCode: 'WT-INTERCOMP' }),
  { ...ev('EV-BAL1-C1', 'BAL-1', 'calibration', -200, '08:00', 'accuracy_10g', 10, 0.03, ['PROV-WSET-77']),
    covers: [{ parameterKey: 'accuracy_10g', points: null }, { parameterKey: 'accuracy_100g', points: null }, { parameterKey: 'accuracy_200mg', points: null }],
    results: [{ parameterKey: 'accuracy_10g', point: 10, asFoundError: 0.03 }, { parameterKey: 'accuracy_100g', point: 100, asFoundError: 0.10 }, { parameterKey: 'accuracy_200mg', point: 0.2, asFoundError: 0.01 }] },
  ev('EV-BAL1-D10-T-37', 'BAL-1', 'check', -37, '07:50', 'accuracy_10g', 10, 0.04, ['W-010'], { checkCode: 'BAL-DAILY' }),
  ...Array.from({ length: 35 }, (_, i) => -36 + i).map((d, i) => ev(`EV-BAL1-D10-T${d}`, 'BAL-1', 'check', d, '07:50', 'accuracy_10g', 10, READINGS[i % READINGS.length], ['W-010'], { checkCode: 'BAL-DAILY' })),
  ev('EV-BAL1-LOW-T-5', 'BAL-1', 'check', -5, '08:00', 'accuracy_200mg', 0.2, 0.01, ['W-0200'], { checkCode: 'BAL-LOW' }),
  ev('EV-P1000-M-72', 'PIP-1000', 'check', -72, '10:00', 'volume_1000ul', 1000, -0.20, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P1000-M-42', 'PIP-1000', 'check', -42, '10:00', 'volume_1000ul', 1000, -0.25, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P1000-M-12', 'PIP-1000', 'check', -12, '10:00', 'volume_1000ul', 1000, -0.31, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P200-M-62', 'PIP-200', 'check', -62, '10:00', 'volume_200ul', 200, -0.25, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P200-M-31', 'PIP-200', 'check', -31, '10:00', 'volume_200ul', 200, -0.45, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P10-M-50', 'PIP-10', 'check', -50, '10:00', 'volume_10ul', 10, -0.5, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P10-M-20', 'PIP-10', 'check', -20, '10:00', 'volume_10ul', 10, -0.9, ['BAL-1'], { checkCode: 'PIP-MONTH' }),
  ev('EV-P10-S-12', 'PIP-10', 'calibration', -12, '13:00', 'volume_10ul', 10, -0.4, ['EPS-BAL-9'], { results: [{ parameterKey: 'volume_10ul', point: 10, asFoundError: -0.4, asLeftError: -0.1 }] }),
];

/** The W-010 certificate: as-found measured T-2 14:00, adjusted back. */
export const w010Trigger = (err = 0.18): Ev => ({
  id: 'EV-W010-C2', labId: 'sample', instrumentId: 'W-010', kind: 'calibration', measuredAt: at(-2, '14:00'), outcome: Math.abs(err) > 0.05 ? 'fail' : 'pass',
  covers: [{ parameterKey: 'mass_10g', points: [10] }], results: [{ parameterKey: 'mass_10g', point: 10, asFoundError: err, asLeftError: 0.01 }], usedReferenceIds: ['PROV-MASS-1'],
});

const bk = (id: string, instrumentId: string, day: number, hhmm: string, ownerId: string, projectKey: string, methodId: string, setPoints: Record<string, number>): EngineBooking => {
  const start = at(day, hhmm);
  return { id, labId: 'sample', instrumentId, ownerId, projectKey, methodId, samples: [`${id}-S1`], setPoints, start, end: new Date(Date.parse(start) + 30 * 60e3).toISOString(), status: 'completed', source: 'sample' };
};
export const s5Bookings = (): EngineBooking[] => [
  // BAL-1: 14 weighings (SAMPLE-LAB 11.3)
  ...[['BW01', -30, 'priya', 'STAB'], ['BW02', -24, 'daniel', 'REL'], ['BW03', -17, 'priya', 'STAB'], ['BW04', -10, 'lukas', 'TT'], ['BW05', -3, 'daniel', 'REL']]
    .map(([id, d, o, p]) => bk(id as string, 'BAL-1', d as number, '09:00', o as string, p as string, 'M-RPA-117', { accuracy_200mg: 0.025, accuracy_10g: 0.025 })),
  ...[['BW06', -35, 'maya'], ['BW07', -22, 'aiko'], ['BW08', -13, 'maya'], ['BW09', -6, 'aiko']].map(([id, d, o]) => bk(id as string, 'BAL-1', d as number, '10:30', o as string, 'PD', 'M-HCP-204', { accuracy_10g: 5 })),
  bk('BW10', 'BAL-1', -19, '10:00', 'aiko', 'PD', 'M-POT-204', { accuracy_10g: 2 }), bk('BW11', 'BAL-1', -11, '10:00', 'aiko', 'PD', 'M-POT-204', { accuracy_10g: 2 }),
  bk('BW12', 'BAL-1', -4, '14:00', 'maya', 'PD', 'M-POT-204', { accuracy_10g: 2 }),
  bk('BW13', 'BAL-1', -26, '09:00', 'daniel', 'REL', 'M-REF-204', { accuracy_10g: 1 }), bk('BW14', 'BAL-1', -8, '09:30', 'lukas', 'TT', 'M-REF-204', { accuracy_10g: 1 }),
  bk('BW00', 'BAL-1', -45, '09:00', 'maya', 'PD', 'M-POT-204', { accuracy_10g: 2 }), // before every window
  // PIP-200: 20 runs T-62 .. T
  ...[['P01', -58, 'priya', 'STAB'], ['P02', -44, 'daniel', 'REL'], ['P03', -33, 'priya', 'STAB'], ['P04', -19, 'lukas', 'TT'], ['P05', -9, 'priya', 'STAB'], ['P06', -2, 'daniel', 'REL']]
    .map(([id, d, o, p]) => bk(id as string, 'PIP-200', d as number, '11:00', o as string, p as string, 'M-RPA-117', { volume_200ul: 200 })),
  ...[-60, -52, -45, -38, -27, -14, -6].map((d, i) => bk(`PH${i + 1}`, 'PIP-200', d, '13:00', i % 2 ? 'aiko' : 'maya', 'PD', 'M-HCP-204', { volume_200ul: 200 })),
  ...[-55, -41, -29, -16, -5].map((d, i) => bk(`PQ${i + 1}`, 'PIP-200', d, '15:00', i < 2 ? 'lukas' : 'aiko', i < 2 ? 'TT' : 'PD', 'M-QPCR-204', { volume_200ul: 200 })),
  ...[-48, -21].map((d, i) => bk(`PP${i + 1}`, 'PIP-200', d, '16:00', 'maya', 'PD', 'M-POT-204', { volume_200ul: 200 })),
  // PIP-10: 5 runs in T-50 .. T-12, one after
  ...[-47, -40, -33, -26, -19].map((d, i) => bk(`T10-${i + 1}`, 'PIP-10', d, '11:00', i < 3 ? 'lukas' : 'aiko', i < 3 ? 'TT' : 'PD', 'M-QPCR-204', { volume_10ul: 10 })),
  bk('T10-6', 'PIP-10', -5, '11:00', 'lukas', 'TT', 'M-QPCR-204', { volume_10ul: 10 }),
];

export async function s5Store(opts: { withTrigger?: number | null } = {}) {
  const s = new MemoryStore();
  await s.upsertLab(lab('main', { reminderLeadDays: 14, jiraProjectKey: 'LABQ', jiraProjectId: '10300', serviceDeskId: '50', requestTypeId: '401', confluenceSpaceId: '7000' }));
  await s.upsertLab(lab('sample'));
  await s.insertPeople(people);
  await s.insertProjects(projects);
  await s.insertInstruments([W010, BAL1, PIP1000, PIP200, PIP10]);
  await s.insertMethods(s5Methods.map(fullMethod));
  await s.insertEvidence(s5Evidence().map(fullEvidence));
  await s.insertBookings(s5Bookings().map(fullBooking));
  return s;
}
