// The board and the instrument page: what the lab opens every day.
import type { Booking, Deviation, EvidenceEvent, Health, Instrument, LabId, Person } from '../../domain/types';
import type { Store } from '../../store/store';
import { AppError } from '../../domain/result';
import { requireLab, type StoredSettings } from '../lab/labs';
import { daysBetween, labDate } from '../lab/tz';
import { HEALTH_ORDER, deriveHealth, lastGoodEvidence, pendingVisit, type LastGood } from './health';
import { withDerivedStatus } from '../booking/bookings';

export interface DeviationSummary {
  id: string;
  number: string;
  status: Deviation['status'];
  instrumentId: string;
  openedAt: string;
  closedAt: string | null;
  affected: number;
  cleared: number;
  decided: number;
}

export type MaintenanceState = 'overdue' | 'due_soon' | 'ok';

export interface BoardInstrument extends Instrument {
  health: Health;
  /** Days to the calibration due date in the lab zone; negative when overdue. */
  daysToDue: number;
  lastGoodEvidence: LastGood[];
  openDeviation: DeviationSummary | null;
  maintenance: { due: string; daysToDue: number; state: MaintenanceState } | null;
  /** A calibration visit recorded without results, waiting for the certificate. */
  pendingVisit: { evidenceId: string; measuredAt: string } | null;
  /** Evidence of the last 56 days plus, per parameter, the newest older event that covers it (the line of the card's trace). */
  recentEvidence: EvidenceEvent[];
}

export interface BoardResult {
  labId: LabId;
  isSample: boolean;
  timeZone: string;
  today: string;
  reminderLeadDays: number;
  instruments: BoardInstrument[];
  counts: Record<Health, number>;
}

export const summarize = (d: Deviation): DeviationSummary => ({
  id: d.id, number: d.number, status: d.status, instrumentId: d.instrumentId, openedAt: d.openedAt, closedAt: d.closedAt,
  affected: d.runs.filter((r) => r.verdict === 'affected').length,
  cleared: d.runs.filter((r) => r.verdict === 'cleared').length,
  decided: d.runs.filter((r) => r.verdict === 'affected' && r.disposition !== null).length,
});

/** Runs the async mapper over the items a few at a time (Forge SQL allows many statements, but not unbounded ones). */
async function inChunks<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

function recent(i: Instrument, evidence: EvidenceEvent[], now: Date): EvidenceEvent[] {
  const cut = now.getTime() - 56 * 86400e3;
  const sorted = [...evidence].sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  const keep = new Set(sorted.filter((e) => Date.parse(e.measuredAt) >= cut).map((e) => e.id));
  for (const p of i.parameters) {
    const older = sorted.find((e) => Date.parse(e.measuredAt) < cut && e.covers.some((c) => c.parameterKey === p.key));
    if (older) keep.add(older.id);
  }
  return sorted.filter((e) => keep.has(e.id)).reverse();
}

function decorate(i: Instrument, evidence: EvidenceEvent[], today: string, lead: number, open: Deviation | undefined, now: Date): BoardInstrument {
  const { health, daysToDue } = deriveHealth({ instrument: i, today, reminderLeadDays: lead, evidence });
  const visit = pendingVisit(evidence);
  let maintenance: BoardInstrument['maintenance'] = null;
  if (i.maintenanceDue) {
    const d = daysBetween(today, i.maintenanceDue);
    maintenance = { due: i.maintenanceDue, daysToDue: d, state: d < 0 ? 'overdue' : d <= lead ? 'due_soon' : 'ok' };
  }
  return {
    ...i, health, daysToDue, lastGoodEvidence: lastGoodEvidence(i, evidence), openDeviation: open ? summarize(open) : null, maintenance,
    pendingVisit: visit ? { evidenceId: visit.id, measuredAt: visit.measuredAt } : null,
    recentEvidence: recent(i, evidence, now),
  };
}

export async function boardList(store: Store, labId: LabId, now: Date): Promise<BoardResult> {
  const lab = await requireLab(store, labId);
  const lead = (lab.settings as StoredSettings).reminderLeadDays;
  const today = labDate(now.getTime(), lab.timeZone);
  const [instruments, deviations] = await Promise.all([store.listInstruments(labId), store.listDeviations(labId)]);
  const evidence = await inChunks(instruments, 12, (i) => store.listEvidence(labId, i.id));
  const openByInstrument = new Map<string, Deviation>();
  for (const d of deviations) if (d.status !== 'closed' && !openByInstrument.has(d.instrumentId)) openByInstrument.set(d.instrumentId, d);

  const rows = instruments.map((i, k) => decorate(i, evidence[k], today, lead, openByInstrument.get(i.id), now));
  const rank = (h: Health) => HEALTH_ORDER.indexOf(h);
  rows.sort((a, b) => rank(a.health) - rank(b.health) || a.daysToDue - b.daysToDue || (a.id < b.id ? -1 : 1));
  const counts = Object.fromEntries(HEALTH_ORDER.map((h) => [h, 0])) as Record<Health, number>;
  for (const r of rows) counts[r.health]++;
  return { labId, isSample: lab.isSample, timeZone: lab.timeZone, today, reminderLeadDays: lead, instruments: rows, counts };
}

export interface InstrumentDetail {
  instrument: BoardInstrument;
  evidence: EvidenceEvent[];
  /** Past 30 days and next 60 days, newest last; a run whose end has passed reads as completed. */
  bookings: Booking[];
  people: Pick<Person, 'id' | 'name' | 'role'>[];
  projects: { key: string; name: string }[];
  methods: { id: string; name: string }[];
  deviations: DeviationSummary[];
  timeZone: string;
  today: string;
}

export async function instrumentDetail(store: Store, labId: LabId, id: unknown, now: Date): Promise<InstrumentDetail> {
  if (typeof id !== 'string' || !id) throw new AppError('invalid_input', 'Say which instrument to open.', { field: 'id' });
  const lab = await requireLab(store, labId);
  const instrument = await store.getInstrument(labId, id);
  if (!instrument) throw new AppError('not_found', `There is no instrument ${id} in this lab.`);
  const today = labDate(now.getTime(), lab.timeZone);
  const from = new Date(now.getTime() - 30 * 86400e3).toISOString();
  const to = new Date(now.getTime() + 60 * 86400e3).toISOString();
  const [evidence, bookings, deviations, people, projects, methods] = await Promise.all([
    store.listEvidence(labId, id), store.bookingsInRange(labId, from, to, [id]), store.listDeviations(labId), store.listPeople(labId), store.listProjects(labId), store.listMethods(labId),
  ]);
  const mine = deviations.filter((d) => d.instrumentId === id);
  const open = mine.find((d) => d.status !== 'closed');
  return {
    instrument: decorate(instrument, evidence, today, (lab.settings as StoredSettings).reminderLeadDays, open, now),
    evidence: [...evidence].sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt)),
    bookings: bookings.map((b) => withDerivedStatus(b, now)),
    people: people.map(({ id: pid, name, role }) => ({ id: pid, name, role })),
    projects: projects.map(({ key, name }) => ({ key, name })),
    methods: methods.map(({ id: mid, name }) => ({ id: mid, name })),
    deviations: mine.map(summarize),
    timeZone: lab.timeZone,
    today,
  };
}
