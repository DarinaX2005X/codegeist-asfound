// Static content of the sample lab: people, projects, methods, instruments with their parameters and checks (SAMPLE-LAB.md sections 1 to 4).
// Everything here is invented and every record carries isSample / labId 'sample'.
import type { CheckDefinition, Instrument, InstrumentKind, Lab, Method, Person, Project } from '../domain/types';
import type { InstrumentParameter, MethodRequirement } from '../domain/impact';
import type { LabClock } from './time';

export const SAMPLE_LAB_ID = 'sample' as const;
export type SampleScenario = 'default' | 'chain';

export const lab: Lab = {
  id: SAMPLE_LAB_ID,
  name: 'Northgate Biologics, QC and Analytical Development',
  timeZone: 'America/New_York',
  isSample: true,
  settings: { reminderLeadDays: 14 },
  rowVersion: 1,
};

export const people: Person[] = [
  { id: 'jordan', name: 'Jordan Ellis', role: 'manager' },
  { id: 'sofia', name: 'Sofia Marchetti', role: 'qa' },
  { id: 'priya', name: 'Priya Raman', role: 'analyst' },
  { id: 'daniel', name: 'Daniel Reyes', role: 'analyst' },
  { id: 'maya', name: 'Maya Okafor', role: 'analyst' },
  { id: 'aiko', name: 'Aiko Tanaka', role: 'analyst' },
  { id: 'lukas', name: 'Lukas Hoffmann', role: 'analyst' },
].map((p) => ({ ...p, role: p.role as Person['role'], labId: SAMPLE_LAB_ID, accountId: null, isSample: true }));

export const projects: Project[] = [
  { key: 'STAB', name: 'API-117 stability study' },
  { key: 'REL', name: 'QC release testing' },
  { key: 'PD', name: 'mAb-204 process development' },
  { key: 'TT', name: 'mAb-204 tech transfer to CMO1' },
].map((p) => ({ ...p, labId: SAMPLE_LAB_ID, jiraProjectKey: null }));

// ---------- methods (section 4) ----------

const req = (parameterKey: string, setPoint: number | null, tolerance: number | 'not_used', instrumentIds: string[] | null = null): MethodRequirement =>
  ({ parameterKey, instrumentIds, setPoint, tolerance });
const hplc = (oven: number | null, ovenTol: number | 'not_used', flow: number, wl: number, wlKey = 'wavelength_accuracy'): MethodRequirement[] => [
  req('column_oven_temp', oven, ovenTol), req('flow_accuracy', flow, 2.0), req(wlKey, wl, 2.0),
];
const BAL1 = ['BAL-1'];

export const methods: Method[] = [
  { id: 'M-SEC-204', name: 'SEC-HPLC aggregates, mAb-204', requirements: [
    ...hplc(25, 2.0, 0.5, 280),
    req('accuracy_100g', 5, 5.0, BAL1), req('accuracy_500g', 5, 0.05, ['BAL-2']), req('buffer_verification', 7.0, 0.05, ['PH-1']),
  ] },
  { id: 'M-RPA-117', name: 'RP-HPLC assay and related substances, API-117 (gradient)', requirements: [
    ...hplc(40, 1.0, 1.0, 254),
    // 25 mg standard weighing: the 100 g check weight proves nothing at this load (S2); the 10 g point is the S5 chain case
    req('accuracy_100g', 0.025, 0.05, BAL1), req('accuracy_10g', 0.025, 'not_used', BAL1), req('volume_200ul', 200, 0.5, ['PIP-200']),
  ] },
  { id: 'M-RPP-204', name: 'RP-HPLC purity, mAb-204 (reduced)', requirements: hplc(40, 2.0, 0.8, 214) },
  { id: 'M-PEP-204', name: 'Peptide map, mAb-204 (RP-HPLC)', requirements: hplc(60, 1.0, 0.3, 214) },
  { id: 'M-BNOH-301', name: 'Benzyl alcohol content, formulation buffer (isocratic HPLC)', requirements: hplc(null, 'not_used', 1.0, 258) },
  { id: 'M-HCP-204', name: 'Host cell protein ELISA, mAb-204', requirements: [
    req('volume_200ul', 200, 2.0, ['PIP-200']), req('volume_100ul', 100, 2.0), req('temperature_mapping', 37, 2.0, ['INC-ST-1']),
    req('absorbance_accuracy', 450, 0.010, ['PLATE-1']),
    req('accuracy_10g', 5, 1.0, BAL1), req('accuracy_100g', 5, 5.0, BAL1), req('accuracy_500g', 5, 0.05, ['BAL-2']), req('buffer_verification', 7.0, 0.05, ['PH-1']),
  ] },
  { id: 'M-QPCR-204', name: 'Residual host cell DNA, qPCR', requirements: [
    req('volume_10ul', 10, 1.0, ['PIP-10']), req('volume_200ul', 200, 1.0, ['PIP-200']), req('block_temperature_accuracy', 60, 1.0, ['QPCR-1']),
  ] },
  { id: 'M-POT-204', name: 'Cell-based potency (MTS viability), mAb-204', requirements: [
    req('temperature_mapping', 37, 1.0, ['INC-CO2-1']), req('co2_accuracy', 5.0, 0.5, ['INC-CO2-1']),
    req('absorbance_accuracy', 490, 0.010, ['PLATE-1']),
    req('volume_1000ul', 1000, 2.0, ['PIP-1000']), req('volume_200ul', 200, 2.0, ['PIP-200']),
    req('accuracy_10g', 2.0, 0.2, BAL1),
  ] },
  // added for the sample scenarios: the reference stock weighing of S5 and the incubation step behind DEV-001
  { id: 'M-REF-204', name: 'Reference stock preparation, mAb-204', requirements: [req('accuracy_10g', 1.0, 0.25, BAL1)] },
  { id: 'M-ADA-204', name: 'Anti-drug antibody screening incubation, mAb-204', requirements: [req('temperature_mapping', 37, 1.0, ['INC-ST-1'])] },
].map((m) => ({ ...m, labId: SAMPLE_LAB_ID, rowVersion: 1 }));

// ---------- instruments (section 3) ----------

const P = (key: string, label: string, unit: string, points: number[], acceptanceLimit: number, setPointUnit?: string): InstrumentParameter =>
  ({ key, label, unit, points, acceptanceLimit, ...(setPointUnit ? { setPointUnit } : {}) });
const covers = (parameterKey: string, points: number[] | null = null) => ({ parameterKey, points });
const check = (code: string, name: string, frequency: CheckDefinition['frequency'], cov: CheckDefinition['covers']): CheckDefinition => ({ code, name, covers: cov, frequency });

export interface InstrumentSpec {
  id: string;
  name: string;
  model: string;
  serial: string;
  location: string;
  kind: InstrumentKind;
  parameters: InstrumentParameter[];
  checks: CheckDefinition[];
  intervalDays: number;
  /** Last passing calibration, as an offset from T. */
  lastCalibration: number;
  /** Due date as an offset from T; derived from last calibration and interval when absent. */
  dueOffset?: number;
}

const hplcParams = (): InstrumentParameter[] => [
  P('column_oven_temp', 'Column oven temperature', '°C', [25, 40, 60], 1.0),
  P('flow_accuracy', 'Flow accuracy', '%', [0.2, 1.0, 2.0], 2.0, 'mL/min'),
  P('flow_precision', 'Flow precision', '% RSD', [1.0], 0.15, 'mL/min'),
  P('wavelength_accuracy', 'Wavelength accuracy (detector)', 'nm', [254, 280], 2.0),
  P('injection_precision', 'Injection volume precision', '% RSD', [5, 10, 20], 0.5, 'µL'),
  P('sample_thermostat_temp', 'Autosampler thermostat (set 4 °C, lab accepts 2 to 8 °C)', '°C', [4], 2.0),
];
const hplcChecks = (): CheckDefinition[] => [
  // SST proves flow, retention and injection precision on every run day; it does not prove oven temperature or wavelength
  check('SST', 'System suitability', 'run', [covers('flow_accuracy'), covers('flow_precision'), covers('injection_precision')]),
  check('OVEN-WK', 'Weekly column oven check, reference thermometer at 40 °C', 'weekly', [covers('column_oven_temp', [40])]),
];
const hplcSpec = (n: number, serial: string, loc: string, lastCalibration: number, dueOffset?: number): InstrumentSpec => ({
  id: `HPLC-${n}`, name: `HPLC-${n}`, model: 'Agilent 1260 Infinity II LC', serial, location: loc, kind: 'hplc',
  parameters: hplcParams(), checks: hplcChecks(), intervalDays: 182, lastCalibration, dueOffset,
});

export function instrumentSpecs(scenario: SampleScenario): InstrumentSpec[] {
  const chain = scenario === 'chain';
  const specs: InstrumentSpec[] = [
    hplcSpec(1, 'DEAAB41732', 'QC Lab 2.14, bench A', -120),
    hplcSpec(2, 'DEAAB41733', 'QC Lab 2.14, bench A', -60),
    hplcSpec(3, 'DEAAB41811', 'QC Lab 2.14, bench B', -183, 181),
    {
      id: 'BAL-1', name: 'BAL-1', model: 'Mettler Toledo XPR205 analytical balance', serial: 'B842016377', location: 'QC Lab 2.10, weighing room', kind: 'balance',
      parameters: [
        P('accuracy_200mg', 'Accuracy at 200 mg', 'mg', [0.2], 0.05, 'g'),
        P('accuracy_10g', 'Accuracy at 10 g', 'mg', [10], chain ? 0.20 : 0.10, 'g'),
        P('accuracy_100g', 'Accuracy at 100 g', 'mg', [100], 0.30, 'g'),
        P('accuracy_200g', 'Accuracy at 200 g', 'mg', [200], 0.50, 'g'),
        P('repeatability', 'Repeatability, 2 x SD at smallest net weight', '%', [], 0.10),
      ],
      checks: [
        check('BAL-DAILY', chain ? 'Daily check weights, 100 g and 10 g' : 'Daily check weight, 100 g', 'daily', chain ? [covers('accuracy_100g', [100]), covers('accuracy_10g', [10])] : [covers('accuracy_100g', [100])]),
        check('BAL-LOW', 'Weekly low-load check, 200 mg weight', 'weekly', [covers('accuracy_200mg', [0.2])]),
      ],
      intervalDays: 365, lastCalibration: -200,
    },
    {
      id: 'BAL-2', name: 'BAL-2', model: 'Mettler Toledo MS4002TS precision balance', serial: 'B730118452', location: 'QC Lab 2.10, buffer prep', kind: 'balance',
      parameters: [P('accuracy_10g', 'Accuracy at 10 g', 'g', [10], 0.02), P('accuracy_500g', 'Accuracy at 500 g', 'g', [500], 0.03), P('accuracy_2kg', 'Accuracy at 2 kg', 'g', [2000], 0.05)],
      checks: [check('BAL-DAILY', 'Daily check weight, 500 g', 'daily', [covers('accuracy_500g', [500])])],
      intervalDays: 365, lastCalibration: -377,
    },
    {
      id: 'PIP-1000', name: 'PIP-1000', model: 'Eppendorf Research plus 100-1000 µL', serial: 'Y0412861', location: 'QC Lab 2.12, bench C', kind: 'pipette',
      parameters: [P('volume_1000ul', 'Volume accuracy at 1000 µL', '%', [1000], 0.6, 'µL'), P('volume_500ul', 'Volume accuracy at 500 µL', '%', [500], 0.8, 'µL'), P('volume_100ul', 'Volume accuracy at 100 µL', '%', [100], 3.0, 'µL')],
      checks: [check('PIP-MONTH', 'Monthly gravimetric check, nominal volume', 'monthly', [covers('volume_1000ul', [1000])])],
      intervalDays: 182, lastCalibration: -70,
    },
    {
      id: 'PIP-200', name: 'PIP-200', model: 'Eppendorf Research plus 20-200 µL', serial: 'Y0398742', location: 'QC Lab 2.12, bench C', kind: 'pipette',
      parameters: [P('volume_200ul', 'Volume accuracy at 200 µL', '%', [200], 0.6, 'µL'), P('volume_100ul', 'Volume accuracy at 100 µL', '%', [100], 0.9, 'µL'), P('volume_20ul', 'Volume accuracy at 20 µL', '%', [20], 2.0, 'µL')],
      checks: [check('PIP-MONTH', 'Monthly gravimetric check, nominal volume', 'monthly', [covers('volume_200ul', [200])])],
      intervalDays: 182, lastCalibration: -95,
    },
    {
      id: 'PIP-10', name: 'PIP-10', model: 'Eppendorf Research plus 0.5-10 µL', serial: 'Y0377195', location: 'QC Lab 2.12, bench D', kind: 'pipette',
      parameters: [P('volume_10ul', 'Volume accuracy at 10 µL', '%', [10], 1.2, 'µL'), P('volume_5ul', 'Volume accuracy at 5 µL', '%', [5], 1.5, 'µL'), P('volume_1ul', 'Volume accuracy at 1 µL', '%', [1], 5.0, 'µL')],
      checks: [check('PIP-MONTH', 'Monthly gravimetric check, nominal volume', 'monthly', [covers('volume_10ul', [10])])],
      intervalDays: 182, lastCalibration: chain ? -12 : -100,
    },
    {
      id: 'INC-CO2-1', name: 'INC-CO2-1', model: 'Thermo Scientific Heracell VIOS 160i CO2 incubator', serial: '42317816', location: 'Cell culture 3.02', kind: 'incubator',
      parameters: [P('temperature_mapping', 'Temperature at 9 mapped points, set 37.0 °C', '°C', [], 1.0), P('co2_accuracy', 'CO2 at 5.0 % against reference', '% abs', [5.0], 0.5)],
      checks: [check('INC-DAILY', 'Daily min/max display read (display sensor only)', 'daily', [covers('co2_accuracy', [5.0])])],
      intervalDays: 365, lastCalibration: -140,
    },
    {
      id: 'INC-ST-1', name: 'INC-ST-1', model: 'Thermo Scientific Heratherm general-purpose incubator', serial: '41905562', location: 'QC Lab 2.16', kind: 'incubator',
      parameters: [P('temperature_mapping', 'Temperature at 9 mapped points, set 37.0 °C', '°C', [], 1.0)],
      checks: [check('INC-DAILY', 'Daily min/max display read', 'daily', [covers('temperature_mapping')])],
      intervalDays: 365, lastCalibration: -160,
    },
    {
      id: 'PLATE-1', name: 'PLATE-1', model: 'Molecular Devices SpectraMax iD5', serial: 'IDF5C20418', location: 'QC Lab 2.18', kind: 'plate_reader',
      parameters: [P('absorbance_accuracy', 'Absorbance accuracy', 'OD', [450, 490], 0.010, 'nm'), P('plate_wavelength_accuracy', 'Wavelength accuracy', 'nm', [450, 490], 2.0)],
      checks: [check('PLATE-QTR', 'Quarterly validation plate, absorbance', 'quarterly', [covers('absorbance_accuracy', [450, 490])])],
      intervalDays: 365, lastCalibration: -353,
    },
    {
      id: 'QPCR-1', name: 'QPCR-1', model: 'Applied Biosystems QuantStudio 5', serial: '272510931', location: 'Molecular lab 3.08', kind: 'qpcr',
      parameters: [P('block_temperature_accuracy', 'Block temperature accuracy', '°C', [60, 95], 0.5), P('block_uniformity', 'Block thermal uniformity', '°C', [], 0.8)],
      checks: [],
      intervalDays: 365, lastCalibration: -90,
    },
    {
      id: 'PH-1', name: 'PH-1', model: 'Mettler Toledo SevenCompact S220', serial: 'B518204731', location: 'QC Lab 2.10, buffer prep', kind: 'ph_meter',
      parameters: [P('buffer_verification', 'Verification buffer reading', 'pH', [4.01, 7.0, 10.01], 0.05)],
      checks: [check('PH-DAILY', 'Daily two-point calibration with slope record', 'daily', [covers('buffer_verification', [4.01, 7.0])])],
      intervalDays: 365, lastCalibration: -275,
    },
    {
      id: 'CENT-1', name: 'CENT-1', model: 'Eppendorf Centrifuge 5425 R', serial: '5406 04512', location: 'Cell culture 3.04', kind: 'centrifuge',
      parameters: [P('speed_accuracy', 'Speed accuracy', '%', [3000, 14000], 2.0, 'rpm'), P('chamber_temperature', 'Chamber temperature at 4 °C', '°C', [4], 2.0)],
      checks: [],
      intervalDays: 365, lastCalibration: -245,
    },
  ];
  if (chain) {
    specs.push({
      id: 'W-010', name: 'W-010', model: 'OIML class E2 check weight, 10 g (set CW-1)', serial: 'CW1-010-2502', location: 'QC Lab 2.10, weighing room', kind: 'other',
      parameters: [P('mass_10g', 'Mass, 10 g', 'mg', [10], 0.05, 'g')],
      checks: [check('WT-INTERCOMP', 'Comparison against QA reference weight REF-10 every 6 weeks', 'monthly', [covers('mass_10g', [10])])],
      intervalDays: 365, lastCalibration: -362,
    });
  }
  return specs;
}

const HPLC_SCHEDULE_NOTE = 'PM with calibration';
export const maintenanceNote = HPLC_SCHEDULE_NOTE;

/** Builds the stored instruments with dates relative to T and the seeded states of section 3 and 8. */
export function buildInstruments(clock: LabClock, scenario: SampleScenario): Instrument[] {
  return instrumentSpecs(scenario).map((s): Instrument => {
    const dueOffset = s.dueOffset ?? s.lastCalibration + s.intervalDays;
    const base: Instrument = {
      id: s.id, labId: SAMPLE_LAB_ID, name: s.name, model: s.model, serial: s.serial, location: s.location, kind: s.kind,
      status: 'in_service', lockReason: null, lockedByDeviationId: null,
      calibrationIntervalDays: s.intervalDays, calibrationDue: clock.ymd(clock.day(dueOffset)),
      maintenanceDue: s.kind === 'hplc' ? clock.ymd(clock.day(dueOffset)) : null,
      assetsObjectKey: null, parameters: s.parameters, checks: s.checks, rowVersion: 1,
    };
    if (s.id === 'CENT-1') {
      return { ...base, status: 'locked', lockReason: `Out of service for rotor repair since ${clock.ymd(clock.workDay(-9))}. Service request SAMPLE-SR-114 is open with the manufacturer.` };
    }
    return base;
  });
}
