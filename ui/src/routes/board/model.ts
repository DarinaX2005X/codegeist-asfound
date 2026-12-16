// The board's view of `board.list` (PLAN: UI ↔ backend) and the pure rules the screen uses: which instruments can be
// used today, in what order, how each one's evidence becomes the kit's mini trace, and the filters.
import type { CheckDefinition, EvidenceEvent, Health, Instrument, InstrumentKind, InstrumentParameter } from '@domain/types';
import type { Evidence, Parameter } from '../../kit/domain/triage';

export interface DeviationSummary {
  id: string;
  number: string;
  status: 'opening' | 'open' | 'closed';
  instrumentId: string;
  openedAt: string;
  closedAt: string | null;
  affected: number;
  cleared: number;
  decided: number;
}

export interface LastGood {
  parameterKey: string;
  label: string;
  evidenceId: string | null;
  kind: 'calibration' | 'check' | null;
  checkCode: string | null;
  measuredAt: string | null;
  coversAllPoints: boolean;
}

export interface BoardInstrument extends Instrument {
  health: Health;
  daysToDue: number;
  lastGoodEvidence: LastGood[];
  openDeviation: DeviationSummary | null;
  maintenance: { due: string; daysToDue: number; state: 'overdue' | 'due_soon' | 'ok' } | null;
  pendingVisit: { evidenceId: string; measuredAt: string } | null;
  /** Evidence of the last eight weeks plus the newest older event per parameter: the card's trace. */
  recentEvidence?: EvidenceEvent[];
}

export interface BoardResult {
  labId: 'main' | 'sample';
  isSample: boolean;
  timeZone: string;
  today: string;
  reminderLeadDays: number;
  instruments: BoardInstrument[];
  counts: Record<Health, number>;
}

/* ---------- time: the kit draws lab-local wall time ('YYYY-MM-DDTHH:mm') ---------- */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function labLocal(iso: string, timeZone: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return `${iso}T00:00`;
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    fmtCache.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/* ---------- today: can it be used, and why not ---------- */

/** Bookings on these are refused (PLAN: booking insert needs in service and calibration not past due). */
export const BLOCKED: Health[] = ['locked', 'out_of_service', 'overdue'];
const ORDER: Health[] = ['locked', 'out_of_service', 'overdue', 'pending_result', 'due_soon', 'ok'];

export const isBlocked = (i: BoardInstrument) => BLOCKED.includes(i.health);

export function sortForToday(list: BoardInstrument[]): BoardInstrument[] {
  return [...list].sort((a, b) => {
    // an open deviation with undecided runs is the lab's first job
    const da = a.openDeviation && a.openDeviation.decided < a.openDeviation.affected ? 0 : 1;
    const db = b.openDeviation && b.openDeviation.decided < b.openDeviation.affected ? 0 : 1;
    return ORDER.indexOf(a.health) - ORDER.indexOf(b.health) || da - db || a.daysToDue - b.daysToDue || a.id.localeCompare(b.id, 'en', { numeric: true });
  });
}

/* ---------- filters ---------- */

export const KIND_LABEL: Record<InstrumentKind, string> = {
  hplc: 'HPLC systems',
  balance: 'Balances',
  pipette: 'Pipettes',
  incubator: 'Incubators',
  plate_reader: 'Plate readers',
  qpcr: 'qPCR systems',
  ph_meter: 'pH meters',
  centrifuge: 'Centrifuges',
  other: 'Other instruments',
};

export interface Filters { kind: string; location: string; text: string }
export const NO_FILTERS: Filters = { kind: 'all', location: 'all', text: '' };

export function applyFilters(list: BoardInstrument[], f: Filters): BoardInstrument[] {
  const q = f.text.trim().toLowerCase();
  return list.filter((i) =>
    (f.kind === 'all' || i.kind === f.kind)
    && (f.location === 'all' || i.location === f.location)
    && (!q || [i.id, i.name, i.model, i.serial, i.location].some((s) => (s ?? '').toLowerCase().includes(q))));
}

/** Options with how many instruments each one selects, so the count stands where it is chosen. */
export function filterOptions(list: BoardInstrument[], f: Filters) {
  const count = (pred: (i: BoardInstrument) => boolean) => list.filter(pred).length;
  const byKind = applyFilters(list, { ...f, kind: 'all' });
  const byLoc = applyFilters(list, { ...f, location: 'all' });
  const kinds = [...new Set(list.map((i) => i.kind))].sort((a, b) => KIND_LABEL[a].localeCompare(KIND_LABEL[b]));
  const locations = [...new Set(list.map((i) => i.location).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const word = (n: number) => `${n} ${n === 1 ? 'instrument' : 'instruments'}`;
  return {
    kinds: [
      { value: 'all', label: 'All kinds', detail: word(byKind.length) },
      ...kinds.map((k) => ({ value: k, label: KIND_LABEL[k], detail: word(count((i) => i.kind === k && byKind.includes(i))) })),
    ],
    locations: [
      { value: 'all', label: 'All locations', detail: word(byLoc.length) },
      ...locations.map((l) => ({ value: l, label: l, detail: word(count((i) => i.location === l && byLoc.includes(i))) })),
    ],
  };
}

/* ---------- the card's trace: one parameter at one point, the one the lab checks most ---------- */

const covers = (e: EvidenceEvent, p: InstrumentParameter, pt: number | null) =>
  e.covers.some((c) => c.parameterKey === p.key && (c.points === null || pt === null || c.points.includes(pt)));
const reading = (e: EvidenceEvent, p: InstrumentParameter, pt: number | null) =>
  e.results.find((r) => r.parameterKey === p.key && (r.point === pt || (pt !== null && r.point === null)) && typeof r.asFoundError === 'number');

function decimalsOf(limit: number): number {
  const s = String(limit);
  const d = s.includes('.') ? s.split('.')[1].length : 0;
  return Math.max(1, Math.min(3, d));
}

export function checkName(i: Pick<Instrument, 'checks'>, e: Pick<EvidenceEvent, 'kind' | 'checkCode'>): string {
  if (e.kind === 'calibration') return 'Calibration';
  const c: CheckDefinition | undefined = i.checks?.find((x) => x.code === e.checkCode);
  return c?.name ?? (e.checkCode ? `${e.checkCode} check` : 'Check');
}

export interface Traced { parameter: Parameter; evidence: Evidence[]; source: InstrumentParameter; point: number | null }

/**
 * Picks the parameter and point with the most numeric readings (the weekly oven check at 40 °C, the daily 100 g check),
 * the failing one when a result failed, and turns each covering event into a point of the kit's mini trace.
 */
export function traceOf(i: BoardInstrument, timeZone: string): Traced | null {
  const ev = i.recentEvidence ?? [];
  if (!i.parameters?.length) return null;
  let best: { p: InstrumentParameter; pt: number | null; score: number } | null = null;
  for (const p of i.parameters) {
    const pts: (number | null)[] = p.points.length ? p.points : [null];
    for (const pt of pts) {
      const n = ev.filter((e) => covers(e, p, pt) && reading(e, p, pt)).length;
      const failed = ev.some((e) => { const r = reading(e, p, pt); return !!r && Math.abs(r.asFoundError!) > p.acceptanceLimit; });
      const score = n + (failed ? 1000 : 0);
      if (!best || score > best.score) best = { p, pt, score };
    }
  }
  if (!best) return null;
  const { p, pt } = best;
  const unit = p.setPointUnit ?? p.unit;
  const parameter: Parameter = {
    key: p.key,
    label: pt === null || p.label.endsWith(pt+' '+unit) ? p.label : p.label+' at '+pt+' '+unit,
    short: p.label.toLowerCase(),
    unit: p.unit,
    limit: p.acceptanceLimit,
    tracedPoint: pt ?? 0,
    points: [pt ?? 0],
    decimals: decimalsOf(p.acceptanceLimit),
  };
  const evidence: Evidence[] = ev
    .filter((e) => covers(e, p, pt) && reading(e, p, pt))
    .map((e) => {
      const r = reading(e, p, pt)!;
      return {
        id: e.id,
        at: labLocal(e.measuredAt, timeZone),
        kind: e.kind,
        title: checkName(i, e),
        covers: [pt ?? 0],
        error: r.asFoundError!,
        pass: Math.abs(r.asFoundError!) <= p.acceptanceLimit,
      };
    });
  return { parameter, evidence, source: p, point: pt };
}
