// Standalone dev page only (vite dev outside Jira; never in the build): the sample lab of SAMPLE-LAB.md shaped as
// `board.list` returns it, so the board can be looked at without a Forge site. `?many=1` grows it to a 70-instrument lab,
// `?empty=1` shows an empty lab, `?after=1` shows HPLC-3 after its deviation was opened.
import type { EvidenceEvent, Health, InstrumentKind, InstrumentParameter, CheckDefinition } from '@domain/types';
import type { Result } from '../../app/api';
import type { BoardInstrument, BoardResult, LastGood } from './model';

const TZ = 'America/New_York';
const q = new URLSearchParams(window.location.search);
let sampleLoaded = !q.has('empty');

const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayAt = (offset: number) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const at = (offset: number, time: string) => `${dayAt(offset)}T${time}:00-05:00`;

let seq = 0;
function ev(instrumentId: string, kind: 'calibration' | 'check', checkCode: string | undefined, offset: number, time: string,
  results: { key: string; point: number | null; e: number; left?: number }[], covers?: { key: string; points: number[] | null }[]): EvidenceEvent {
  const res = results.map((r) => ({ parameterKey: r.key, point: r.point, asFoundError: r.e, asLeftError: r.left ?? null }));
  return {
    id: `ev-${++seq}`, labId: 'sample', instrumentId, kind, checkCode, measuredAt: at(offset, time), recordedAt: at(offset, time), recordedByAccountId: null,
    outcome: 'pass', covers: (covers ?? results.map((r) => ({ key: r.key, points: r.point === null ? null : [r.point] }))).map((c) => ({ parameterKey: c.key, points: c.points })),
    results: res,
  };
}

const P = (key: string, label: string, unit: string, points: number[], limit: number, setPointUnit?: string): InstrumentParameter =>
  ({ key, label, unit, points, acceptanceLimit: limit, ...(setPointUnit ? { setPointUnit } : {}) });
const C = (code: string, name: string, key: string, points: number[] | null, frequency: CheckDefinition['frequency']): CheckDefinition =>
  ({ code, name, covers: [{ parameterKey: key, points }], frequency });

interface Seed {
  id: string; name: string; model: string; location: string; kind: InstrumentKind; status?: BoardInstrument['status']; lockReason?: string;
  dueOffset: number; maintOffset?: number; params: InstrumentParameter[]; checks: CheckDefinition[]; evidence: EvidenceEvent[]; pending?: string;
}

const wave = (n: number, k: number, amp: number) => Math.round((Math.sin(n * 1.7 + k) * 0.5 + 0.35) * amp * 1000) / 1000;
function series(id: string, code: string, key: string, point: number | null, every: number, from: number, time: string, amp: number) {
  const out: EvidenceEvent[] = [];
  for (let d = from, n = 0; d <= 0; d += every, n++) {
    const wd = new Date(`${dayAt(d)}T12:00:00Z`).getUTCDay();
    if (every === 1 && (wd === 0 || wd === 6)) continue;
    out.push(ev(id, 'check', code, d, time, [{ key, point, e: wave(n, id.length, amp) }]));
  }
  return out;
}

const oven = P('column_oven_temp', 'Column oven temperature', '°C', [25, 40, 60], 1.0);
const flow = P('flow_accuracy', 'Flow accuracy', '%', [0.2, 1.0, 2.0], 2.0, 'mL/min');
const hplcChecks = [C('OVEN-WK', 'Weekly oven check', 'column_oven_temp', [40], 'weekly'), C('SST', 'System suitability', 'flow_accuracy', null, 'run')];
const hplcCal = (id: string, offset: number, e40: number) => ev(id, 'calibration', undefined, offset, '10:00', [
  { key: 'column_oven_temp', point: 25, e: 0.2 }, { key: 'column_oven_temp', point: 40, e: e40 }, { key: 'column_oven_temp', point: 60, e: 0.2 }, { key: 'flow_accuracy', point: 1.0, e: 0.4 },
]);
const weekly = (id: string, last: number, vals: number[]) => vals.map((v, k) => ev(id, 'check', 'OVEN-WK', last - 7 * (vals.length - 1 - k), '11:30', [{ key: 'column_oven_temp', point: 40, e: v }]));

function seeds(): Seed[] {
  const pip = (id: string, nominal: number, limit: number, model: string, last: number) => ({
    id, name: `Pipette ${model}`, model: `Eppendorf Research plus ${model}`, location: 'ELISA bench', kind: 'pipette' as const, dueOffset: id === 'PIP-200' ? 85 : 120,
    params: [P('volume', 'Systematic error', '%', [nominal], limit, 'µL')], checks: [C('PIP-MONTH', 'Monthly gravimetric check', 'volume', [nominal], 'monthly')],
    evidence: [ev(id, 'check', 'PIP-MONTH', last - 30, '10:00', [{ key: 'volume', point: nominal, e: -0.25 }]), ev(id, 'check', 'PIP-MONTH', last, '10:00', [{ key: 'volume', point: nominal, e: -0.31 }])],
  });
  return [
    { id: 'HPLC-1', name: 'HPLC-1', model: 'Agilent 1260 Infinity II LC', location: 'Analytical lab, bench 1', kind: 'hplc', dueOffset: 62, params: [oven, flow], checks: hplcChecks,
      evidence: [hplcCal('HPLC-1', -120, 0.4), ...weekly('HPLC-1', -3, [0.3, 0.4, 0.2, 0.3, 0.4, 0.3, 0.4])] },
    { id: 'HPLC-2', name: 'HPLC-2', model: 'Agilent 1260 Infinity II LC', location: 'Analytical lab, bench 2', kind: 'hplc', dueOffset: 122, params: [oven, flow], checks: hplcChecks,
      evidence: [hplcCal('HPLC-2', -60, 0.2), ...weekly('HPLC-2', -4, [0.1, 0.2, 0.2, 0.1, 0.3, 0.2, 0.1])] },
    { id: 'HPLC-3', name: 'HPLC-3', model: 'Agilent 1260 Infinity II LC', location: 'Analytical lab, bench 3', kind: 'hplc', dueOffset: 0, params: [oven, flow], checks: hplcChecks,
      evidence: [hplcCal('HPLC-3', -183, 0.3), ...weekly('HPLC-3', -9, [0.2, 0.1, 0.3, 0.2, 0.3, 0.3]), { ...ev('HPLC-3', 'calibration', undefined, -1, '10:00', []), covers: [{ parameterKey: 'column_oven_temp', points: null }] }],
      pending: at(-1, '10:00') },
    { id: 'BAL-1', name: 'BAL-1', model: 'Mettler Toledo XPR205 analytical balance', location: 'Weighing room', kind: 'balance', dueOffset: 165,
      params: [P('accuracy_100g', 'Accuracy', 'mg', [100], 0.3, 'g')], checks: [C('BAL-DAILY', 'Daily check weight', 'accuracy_100g', [100], 'daily')],
      evidence: series('BAL-1', 'BAL-DAILY', 'accuracy_100g', 100, 1, -40, '07:50', 0.2) },
    { id: 'BAL-2', name: 'BAL-2', model: 'Mettler Toledo MS4002TS precision balance', location: 'Media prep room', kind: 'balance', dueOffset: -12,
      params: [P('accuracy_500g', 'Accuracy', 'g', [500], 0.03, 'g')], checks: [C('BAL-DAILY', 'Daily check weight', 'accuracy_500g', [500], 'daily')],
      evidence: series('BAL-2', 'BAL-DAILY', 'accuracy_500g', 500, 1, -40, '07:48', 0.02) },
    pip('PIP-1000', 1000, 0.6, '100–1000 µL', -12),
    pip('PIP-200', 200, 0.6, '20–200 µL', -31),
    pip('PIP-10', 10, 1.2, '0.5–10 µL', -20),
    { id: 'INC-CO2-1', name: 'INC-CO2-1', model: 'Thermo Scientific Heracell VIOS 160i', location: 'Cell culture room', kind: 'incubator', dueOffset: 225,
      params: [P('chamber_temp', 'Chamber temperature', '°C', [37], 1.0)], checks: [C('INC-DAILY', 'Daily reading', 'chamber_temp', [37], 'daily')],
      evidence: series('INC-CO2-1', 'INC-DAILY', 'chamber_temp', 37, 1, -40, '08:00', 0.4) },
    { id: 'INC-ST-1', name: 'INC-ST-1', model: 'Thermo Scientific Heratherm incubator', location: 'ELISA bench', kind: 'incubator', dueOffset: 205,
      params: [P('chamber_temp', 'Chamber temperature', '°C', [37], 1.0)], checks: [C('INC-DAILY', 'Daily reading', 'chamber_temp', [37], 'daily')],
      evidence: series('INC-ST-1', 'INC-DAILY', 'chamber_temp', 37, 1, -40, '08:05', 0.6) },
    { id: 'PLATE-1', name: 'PLATE-1', model: 'Molecular Devices SpectraMax iD5', location: 'ELISA bench', kind: 'plate_reader', dueOffset: 12,
      params: [P('absorbance_450', 'Absorbance accuracy', 'OD', [450], 0.01, 'nm')], checks: [C('PLATE-QTR', 'Quarterly plate check', 'absorbance_450', [450], 'quarterly')],
      evidence: [ev('PLATE-1', 'check', 'PLATE-QTR', -95, '09:00', [{ key: 'absorbance_450', point: 450, e: 0.004 }]), ev('PLATE-1', 'check', 'PLATE-QTR', -13, '09:00', [{ key: 'absorbance_450', point: 450, e: 0.006 }])] },
    { id: 'QPCR-1', name: 'QPCR-1', model: 'Applied Biosystems QuantStudio 5', location: 'PCR room', kind: 'qpcr', dueOffset: 275,
      params: [P('block_temp', 'Block temperature', '°C', [60, 95], 0.5)], checks: [],
      evidence: [ev('QPCR-1', 'calibration', undefined, -90, '09:00', [{ key: 'block_temp', point: 60, e: 0.1 }, { key: 'block_temp', point: 95, e: 0.2 }])] },
    { id: 'PH-1', name: 'PH-1', model: 'Mettler Toledo SevenCompact S220', location: 'Media prep room', kind: 'ph_meter', dueOffset: 200, maintOffset: 90,
      params: [P('slope', 'Electrode slope', '%', [], 5)], checks: [C('PH-DAILY', 'Daily two-buffer calibration', 'slope', null, 'daily')],
      evidence: [{ ...ev('PH-1', 'check', 'PH-DAILY', 0, '07:30', []), covers: [{ parameterKey: 'slope', points: null }] }] },
    { id: 'CENT-1', name: 'CENT-1', model: 'Eppendorf Centrifuge 5425 R', location: 'Sample prep room', kind: 'centrifuge', status: 'locked', lockReason: 'Out of service for rotor repair, service request open', dueOffset: 140,
      params: [P('speed', 'Speed accuracy', '%', [3000, 14000], 2, 'rpm')], checks: [],
      evidence: [ev('CENT-1', 'calibration', undefined, -220, '09:00', [{ key: 'speed', point: 14000, e: 0.6 }])] },
  ];
}

function grow(list: Seed[]): Seed[] {
  if (!q.has('many')) return list;
  const extra: Seed[] = [];
  const rooms = ['Analytical lab, bench 4', 'Analytical lab, bench 5', 'Stability chamber room', 'Microbiology lab', 'QC release lab', 'Formulation lab'];
  for (let n = 0; extra.length < 56; n++) {
    const base = list[n % list.length];
    if (base.id === 'HPLC-3' || base.id === 'CENT-1') continue;
    const num = 4 + Math.floor(n / list.length);
    const id = base.id.replace(/-\d+$/, `-${num}${n % 3}`);
    extra.push({ ...base, id, location: rooms[n % rooms.length], dueOffset: n % 17 === 0 ? -3 : n % 11 === 0 ? 9 : base.dueOffset + n, evidence: base.evidence.map((e) => ({ ...e, id: `${e.id}-${id}`, instrumentId: id })) });
  }
  return [...list, ...extra];
}

const within = (e: EvidenceEvent, p: InstrumentParameter) => e.results.filter((r) => r.parameterKey === p.key).every((r) => r.asFoundError === null || Math.abs(r.asFoundError) <= p.acceptanceLimit);

function toBoard(s: Seed): BoardInstrument {
  const after = q.has('after') && s.id === 'HPLC-3';
  const evidence = after
    ? [...s.evidence.slice(0, -1), ev('HPLC-3', 'calibration', undefined, -1, '10:00', [{ key: 'column_oven_temp', point: 25, e: 0.2, left: 0.1 }, { key: 'column_oven_temp', point: 40, e: 1.4, left: 0.1 }, { key: 'column_oven_temp', point: 60, e: 0.4, left: 0.1 }])]
    : s.evidence;
  const status = after ? 'locked' : s.status ?? 'in_service';
  const due = dayAt(s.id === 'HPLC-3' ? 179 : s.dueOffset);
  const daysToDue = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  const pending = !after && s.pending ? { evidenceId: s.evidence[s.evidence.length - 1].id, measuredAt: s.pending } : null;
  const health: Health = status === 'locked' ? 'locked' : status !== 'in_service' ? 'out_of_service' : daysToDue < 0 ? 'overdue' : daysToDue <= 14 ? 'due_soon' : pending ? 'pending_result' : 'ok';
  const lastGoodEvidence: LastGood[] = s.params.map((p) => {
    const g = [...evidence].reverse().find((e) => e.covers.some((c) => c.parameterKey === p.key) && within(e, p) && (e.results.length > 0 || e.kind === 'check'));
    return { parameterKey: p.key, label: p.label, evidenceId: g?.id ?? null, kind: g?.kind ?? null, checkCode: g?.checkCode ?? null, measuredAt: g?.measuredAt ?? null, coversAllPoints: true };
  });
  const maintenance = s.maintOffset !== undefined ? { due: dayAt(s.maintOffset), daysToDue: s.maintOffset, state: s.maintOffset < 0 ? 'overdue' as const : s.maintOffset <= 14 ? 'due_soon' as const : 'ok' as const } : null;
  return {
    id: s.id, labId: 'sample', name: s.name, model: s.model, serial: `DEAAB${(s.id.length * 7919) % 100000}`, location: s.location, kind: s.kind, status,
    lockReason: after ? 'Column oven out of tolerance at 40 °C' : s.lockReason ?? null, lockedByDeviationId: after ? 'dev-2' : null,
    calibrationIntervalDays: 365, calibrationDue: due, maintenanceDue: maintenance?.due ?? null, assetsObjectKey: null, parameters: s.params, checks: s.checks, rowVersion: 1,
    health, daysToDue, lastGoodEvidence, maintenance, pendingVisit: pending,
    openDeviation: after ? { id: 'dev-2', number: 'DEV-002', status: 'open', instrumentId: 'HPLC-3', openedAt: new Date(Date.now() - 20 * 60000).toISOString(), closedAt: null, affected: 9, cleared: 5, decided: 0 } : null,
    recentEvidence: evidence.filter((e) => Date.parse(e.measuredAt) >= Date.now() - 56 * 86400000 || e === evidence.filter((x) => Date.parse(x.measuredAt) < Date.now() - 56 * 86400000).pop()),
  };
}

export async function devBoard(labId: string): Promise<Result<BoardResult>> {
  await new Promise((r) => setTimeout(r, 250));
  const list = (labId === 'sample' || q.has('sample')) && sampleLoaded ? grow(seeds()).map(toBoard) : [];
  const counts = { locked: 0, out_of_service: 0, overdue: 0, due_soon: 0, pending_result: 0, ok: 0 } as Record<Health, number>;
  for (const i of list) counts[i.health]++;
  return { ok: true, data: { labId: labId as 'main' | 'sample', isSample: labId === 'sample', timeZone: TZ, today, reminderLeadDays: 14, instruments: list, counts } };
}

export async function devLoadSample(): Promise<Result<unknown>> {
  await new Promise((r) => setTimeout(r, 900));
  sampleLoaded = true;
  return { ok: true, data: { counts: { instruments: 14 } } };
}
