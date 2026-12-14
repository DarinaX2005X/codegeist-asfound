// Bookings that refuse (PLAN: Booking insert). The booking is one conditional INSERT in the store; when it inserts nothing,
// the store reads back why and this service turns the reason into words the person can act on: which deviation holds the
// instrument, since when it is overdue, who has the slot. Bookings are the run log the impact engine reads, so nothing here
// edits a past run and a double click can never make two.
import { AppError } from '../../domain/result';
import type { Booking, BookingSource, Instrument, Lab, LabId, Method, Person } from '../../domain/types';
import type { BookingRefusal, Store } from '../../store/store';
import { getAtlassian, path, type AtlassianClient } from '../../adapters/atlassian/client';
import { requireLab } from '../lab/labs';
import { deriveHealth } from '../board/health';
import { humanDate, humanDateTime, humanTime, labDate, resolveLocal } from '../lab/tz';

const MIN_MINUTES = 5;
const MAX_DAYS = 14;
const PAST_LIMIT_DAYS = 366;
const FUTURE_LIMIT_DAYS = 731;
const DAY = 86400e3;

export interface CreateBookingInput {
  instrumentId?: unknown;
  start?: unknown;
  end?: unknown;
  methodId?: unknown;
  projectKey?: unknown;
  ownerId?: unknown;
  samples?: unknown;
  setPoints?: unknown;
  notes?: unknown;
}

export interface CreateBookingContext {
  accountId: string | null;
  now: Date;
  source?: BookingSource;
  client?: AtlassianClient;
}

export interface CreatedBooking {
  booking: Booking;
  /** True when the same person had already booked exactly this slot (a double click): nothing new was created. */
  deduplicated: boolean;
}

/** A booking whose end has passed reads as completed unless it was cancelled. */
export function withDerivedStatus(b: Booking, now: Date): Booking {
  return b.status === 'booked' && Date.parse(b.end) <= now.getTime() ? { ...b, status: 'completed' } : b;
}

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/** An instant from "2026-12-15T09:00:00-05:00" or "…Z", or from a wall-clock time in the lab zone ("2026-12-15T09:00"). */
export function parseInstant(value: unknown, tz: string, field: string): number {
  if (typeof value !== 'string' || !value.trim()) throw new AppError('invalid_time', `Give the ${field} time of the booking.`, { field });
  const v = value.trim();
  if (ISO_WITH_OFFSET.test(v)) {
    const ms = Date.parse(v);
    if (Number.isNaN(ms)) throw new AppError('invalid_time', `"${v}" is not a valid ${field} time.`, { field });
    return ms;
  }
  const r = resolveLocal(v, tz);
  if (r.kind === 'ok') return r.ms;
  if (r.kind === 'gap') throw new AppError('invalid_time', `${v.replace('T', ' ')} does not exist in ${tz}: the clocks change that night. Pick a time after the change.`, { field });
  throw new AppError('invalid_time', `"${v}" is not a valid ${field} time. Use a date and time such as 2026-12-15T09:00.`, { field });
}

function cleanSamples(v: unknown): string[] {
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[;,\n]/) : null;
  if (!list) throw new AppError('invalid_input', 'Samples must be a list of sample ids.', { field: 'samples' });
  const out = [...new Set(list.map((s) => String(s).trim()).filter(Boolean))];
  if (out.length > 200) throw new AppError('invalid_input', 'A booking holds at most 200 samples.', { field: 'samples' });
  if (out.some((s) => s.length > 80)) throw new AppError('invalid_input', 'A sample id is at most 80 characters.', { field: 'samples' });
  return out;
}

function cleanSetPoints(v: unknown, instrument: Instrument): Record<string, number | null> {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new AppError('invalid_input', 'Set points must be a value per parameter.', { field: 'setPoints' });
  const known = new Set(instrument.parameters.map((p) => p.key));
  const out: Record<string, number | null> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!known.has(k)) throw new AppError('invalid_input', `${instrument.name} has no parameter "${k}".`, { field: 'setPoints' });
    if (raw === null || raw === '') { out[k] = null; continue; }
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) throw new AppError('invalid_input', `The set point for "${k}" must be a number.`, { field: 'setPoints' });
    out[k] = n;
  }
  return out;
}

/** The method's default set points fill in what the booking did not say (the form prefills them; Rovo and CSV rely on this). */
function prefillSetPoints(method: Method | null, instrument: Instrument, given: Record<string, number | null>): Record<string, number | null> {
  if (!method) return given;
  const out = { ...given };
  for (const req of method.requirements) {
    if (req.tolerance === 'not_used' || req.setPoint === null || out[req.parameterKey] !== undefined) continue;
    if (req.instrumentIds && !req.instrumentIds.includes(instrument.id)) continue;
    if (instrument.parameters.some((p) => p.key === req.parameterKey)) out[req.parameterKey] = req.setPoint;
  }
  return out;
}

const personIdFor = (accountId: string) => `acct-${accountId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)}`;

/** The lab person that stands for a Jira user, created the first time they book. */
export async function ensurePersonForAccount(store: Store, lab: Lab, accountId: string, client: AtlassianClient): Promise<Person> {
  const people = await store.listPeople(lab.id);
  const found = people.find((p) => p.accountId === accountId);
  if (found) return found;
  let name = 'Lab user';
  try {
    const r = await client.request<{ displayName?: string }>({ product: 'jira', as: 'user', method: 'GET', path: path`/rest/api/3/user?accountId=${accountId}` });
    if (r.status === 200 && r.json?.displayName) name = r.json.displayName;
  } catch { /* the name is cosmetic */ }
  const person: Person = { id: personIdFor(accountId), labId: lab.id, name, role: 'analyst', accountId, isSample: lab.isSample };
  try { await store.insertPeople([person]); } catch { /* created by a parallel request */ }
  return (await store.listPeople(lab.id)).find((p) => p.accountId === accountId) ?? person;
}

function newId(): string {
  return `bk-${globalThis.crypto.randomUUID()}`;
}

export async function createBooking(store: Store, labId: LabId, input: CreateBookingInput, ctx: CreateBookingContext): Promise<CreatedBooking> {
  const client = ctx.client ?? getAtlassian();
  const lab = await requireLab(store, labId, client);
  const tz = lab.timeZone;
  const nowMs = ctx.now.getTime();

  // 1. Input that can never be right: refused before the instrument is even looked at.
  if (typeof input.instrumentId !== 'string' || !input.instrumentId.trim()) throw new AppError('invalid_input', 'Pick an instrument to book.', { field: 'instrumentId' });
  const startMs = parseInstant(input.start, tz, 'start');
  const endMs = parseInstant(input.end, tz, 'end');
  if (endMs <= startMs) throw new AppError('invalid_time', 'The booking has to end after it starts.', { field: 'end' });
  if (endMs - startMs < MIN_MINUTES * 60e3) throw new AppError('invalid_time', `A booking is at least ${MIN_MINUTES} minutes long.`, { field: 'end' });
  if (endMs - startMs > MAX_DAYS * DAY) throw new AppError('invalid_time', `A booking is at most ${MAX_DAYS} days long. Split a longer run into several bookings.`, { field: 'end' });
  if (startMs < nowMs - PAST_LIMIT_DAYS * DAY) throw new AppError('invalid_time', 'That start is more than a year in the past. Check the date.', { field: 'start' });
  if (startMs > nowMs + FUTURE_LIMIT_DAYS * DAY) throw new AppError('invalid_time', 'That start is more than two years ahead. Check the date.', { field: 'start' });
  const projectKey = typeof input.projectKey === 'string' ? input.projectKey.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(projectKey)) throw new AppError('invalid_input', 'Give the project code the run belongs to, for example STAB.', { field: 'projectKey' });
  const notes = input.notes === undefined || input.notes === null ? '' : String(input.notes);
  if (notes.length > 2000) throw new AppError('invalid_input', 'Notes are at most 2000 characters.', { field: 'notes' });
  const samples = cleanSamples(input.samples);

  const instrument = await store.getInstrument(labId, input.instrumentId.trim());
  if (!instrument) throw new AppError('not_found', `There is no instrument ${input.instrumentId} in this lab.`, { field: 'instrumentId' });

  let method: Method | null = null;
  if (input.methodId !== undefined && input.methodId !== null && input.methodId !== '') {
    method = (await store.listMethods(labId)).find((m) => m.id === input.methodId) ?? null;
    if (!method) throw new AppError('invalid_input', `There is no method ${String(input.methodId)} in this lab.`, { field: 'methodId' });
  }
  const setPoints = prefillSetPoints(method, instrument, cleanSetPoints(input.setPoints, instrument));

  let owner: Person | undefined;
  if (typeof input.ownerId === 'string' && input.ownerId) {
    owner = (await store.listPeople(labId)).find((p) => p.id === input.ownerId);
    if (!owner) throw new AppError('invalid_input', 'That person is not in this lab.', { field: 'ownerId' });
  } else if (ctx.accountId) {
    owner = await ensurePersonForAccount(store, lab, ctx.accountId, client);
  } else {
    throw new AppError('invalid_input', 'Say who the run belongs to.', { field: 'ownerId' });
  }

  // 2. The one conditional insert. The calibration must still be valid on the day of the run, in the lab's zone.
  const runDate = labDate(startMs, tz);
  const booking: Booking = {
    id: newId(), labId, instrumentId: instrument.id, ownerId: owner.id, projectKey, methodId: method?.id ?? null, samples, setPoints,
    start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(),
    status: endMs <= nowMs ? 'completed' : 'booked', source: ctx.source ?? 'calendar', notes,
    displacedByDeviationId: null, createdByAccountId: ctx.accountId, rowVersion: 1,
  };
  const result = await store.createBookingIfFree(booking, runDate);
  if (result.created) return { booking: result.booking ?? booking, deduplicated: false };

  const refusal = result.refusal;
  if (!refusal) throw new AppError('internal', 'The booking was not saved.', { retryable: true });

  // A double click: the same person, the same instrument, the same minutes. The first click already made the booking.
  if (refusal.code === 'overlap') {
    const c = refusal.conflict;
    if (c.ownerId === owner.id && c.instrumentId === instrument.id && Date.parse(c.start) === startMs && Date.parse(c.end) === endMs) {
      return { booking: c, deduplicated: true };
    }
  }
  throw await refusalError(store, lab, instrument, refusal, { startMs, endMs, runDate, now: ctx.now });
}

async function refusalError(store: Store, lab: Lab, instrument: Instrument, refusal: BookingRefusal, when: { startMs: number; endMs: number; runDate: string; now: Date }): Promise<AppError> {
  const tz = lab.timeZone;
  const name = instrument.name || instrument.id;
  switch (refusal.code) {
    case 'not_found':
      return new AppError('not_found', `There is no instrument ${instrument.id} in this lab.`, { field: 'instrumentId' });
    case 'locked': {
      const dev = refusal.deviationId ? await store.getDeviation(lab.id, refusal.deviationId) : null;
      const number = dev?.number ?? null;
      const why = refusal.lockReason ? ` (${refusal.lockReason.replace(/[.\s]+$/, '')})` : '';
      return new AppError('locked',
        `${name} is locked${number ? ` by deviation ${number}` : ''}${why}. It cannot be booked until the lock is released.`,
        { details: { deviationId: refusal.deviationId, deviationNumber: number, lockReason: refusal.lockReason, instrumentId: instrument.id } });
    }
    case 'out_of_service':
    case 'retired':
      return new AppError('out_of_service',
        refusal.code === 'retired' ? `${name} is retired and cannot be booked.` : `${name} is out of service${instrument.lockReason ? `: ${instrument.lockReason.replace(/[.\s]+$/, '')}` : ''}. It cannot be booked until it is back in service.`,
        { details: { instrumentId: instrument.id, status: refusal.code } });
    case 'overdue': {
      const today = labDate(when.now.getTime(), tz);
      const due = refusal.calibrationDue;
      const sinceToday = due < today;
      const message = sinceToday
        ? `${name} has been overdue for calibration since ${humanDate(due)}. Record its calibration before booking it.`
        : `${name}'s calibration runs out on ${humanDate(due)}, before the run on ${humanDate(when.runDate)}. Book a date on or before ${humanDate(due)}, or record its calibration first.`;
      return new AppError('overdue', message, { details: { instrumentId: instrument.id, calibrationDue: due, overdueSince: sinceToday ? due : null } });
    }
    case 'overlap': {
      const c = refusal.conflict;
      const people = await store.listPeople(lab.id);
      const owner = people.find((p) => p.id === c.ownerId);
      const cs = Date.parse(c.start);
      const ce = Date.parse(c.end);
      const sameDay = labDate(cs, tz) === labDate(ce, tz);
      const span = sameDay ? `${humanTime(cs, tz)} to ${humanTime(ce, tz)} on ${humanDate(labDate(cs, tz))}` : `${humanDateTime(cs, tz)} to ${humanDateTime(ce, tz)}`;
      const free = await nextFreeSlot(store, lab.id, instrument, when.startMs, when.endMs - when.startMs);
      const alternatives = await alternativesFor(store, lab, instrument, when);
      const tail = free ? ` The next free slot of the same length starts ${humanDateTime(Date.parse(free.start), tz)}.` : '';
      return new AppError('overlap',
        `${name} is already booked by ${owner?.name ?? 'someone else'} from ${span}.${tail}`,
        { details: { conflict: { bookingId: c.id, owner: owner?.name ?? null, ownerId: c.ownerId, start: c.start, end: c.end, projectKey: c.projectKey }, nextFree: free, alternatives } });
    }
  }
}

/** The earliest slot of the same length at or after `fromMs` on this instrument, looking two weeks ahead. */
export async function nextFreeSlot(store: Store, labId: LabId, instrument: Instrument, fromMs: number, durationMs: number): Promise<{ start: string; end: string } | null> {
  const horizon = fromMs + 14 * DAY;
  const taken = (await store.bookingsInRange(labId, new Date(fromMs).toISOString(), new Date(horizon + durationMs).toISOString(), [instrument.id]))
    .filter((b) => b.status === 'booked' || b.status === 'completed')
    .map((b) => [Date.parse(b.start), Date.parse(b.end)] as const)
    .sort((a, b) => a[0] - b[0]);
  let cand = fromMs;
  for (const [s, e] of taken) {
    if (e <= cand) continue;
    if (s >= cand + durationMs) break;
    cand = e;
  }
  if (cand > horizon) return null;
  return { start: new Date(cand).toISOString(), end: new Date(cand + durationMs).toISOString() };
}

/** Other instruments of the same kind that are usable and free for the requested time. */
async function alternativesFor(store: Store, lab: Lab, instrument: Instrument, when: { startMs: number; endMs: number; runDate: string; now: Date }) {
  const all = await store.listInstruments(lab.id);
  const candidates = all.filter((i) => i.id !== instrument.id && i.kind === instrument.kind && i.status === 'in_service' && i.calibrationDue >= when.runDate);
  if (!candidates.length) return [];
  const busy = new Set(
    (await store.bookingsInRange(lab.id, new Date(when.startMs).toISOString(), new Date(when.endMs).toISOString(), candidates.map((i) => i.id)))
      .filter((b) => (b.status === 'booked' || b.status === 'completed') && Date.parse(b.start) < when.endMs && Date.parse(b.end) > when.startMs)
      .map((b) => b.instrumentId),
  );
  return candidates
    .filter((i) => !busy.has(i.id))
    .sort((a, b) => Number(b.location === instrument.location) - Number(a.location === instrument.location) || (a.id < b.id ? -1 : 1))
    .slice(0, 5)
    .map((i) => ({ id: i.id, name: i.name, location: i.location }));
}

export async function cancelBooking(store: Store, labId: LabId, payload: { id?: unknown; expectedVersion?: unknown }, ctx: { accountId: string | null; now: Date }): Promise<Booking> {
  await requireLab(store, labId);
  if (typeof payload.id !== 'string' || !payload.id) throw new AppError('invalid_input', 'Say which booking to cancel.', { field: 'id' });
  if (typeof payload.expectedVersion !== 'number') throw new AppError('invalid_input', 'The booking version is missing. Reload the calendar and try again.', { field: 'expectedVersion' });
  const current = await store.getBooking(labId, payload.id);
  if (!current) throw new AppError('not_found', 'That booking does not exist any more.');
  if (current.status === 'cancelled') return current; // cancelling twice is the same as once
  if (current.rowVersion !== payload.expectedVersion) throw new AppError('stale', 'Somebody changed this booking. Reload it and try again.', { details: { current } });
  if (current.status !== 'booked' || Date.parse(current.end) <= ctx.now.getTime()) {
    throw new AppError('invalid_input', 'This run has already happened. It stays in the run log, so it cannot be cancelled.');
  }
  if (current.createdByAccountId && ctx.accountId !== current.createdByAccountId) {
    const people = await store.listPeople(labId);
    const owner = people.find((p) => p.id === current.ownerId);
    const caller = people.find((p) => p.accountId === ctx.accountId);
    const privileged = caller && (caller.role === 'manager' || caller.role === 'qa');
    if (owner?.accountId !== ctx.accountId && !privileged) throw new AppError('forbidden', 'Only the person who booked it, its owner, or a lab manager can cancel this booking.');
  }
  const saved = await store.updateBooking({ ...current, status: 'cancelled' }, payload.expectedVersion);
  if (!saved) {
    const now = await store.getBooking(labId, payload.id);
    throw new AppError('stale', 'Somebody changed this booking. Reload it and try again.', { details: { current: now } });
  }
  return saved;
}

export interface RangeResult {
  from: string;
  to: string;
  timeZone: string;
  bookings: Booking[];
  instruments: (Instrument & { health: string; bookable: boolean })[];
  people: Pick<Person, 'id' | 'name' | 'role'>[];
}

export async function bookingsRange(store: Store, labId: LabId, payload: { from?: unknown; to?: unknown; instrumentIds?: unknown }, now: Date): Promise<RangeResult> {
  const lab = await requireLab(store, labId);
  const from = parseInstant(payload.from, lab.timeZone, 'from');
  const to = parseInstant(payload.to, lab.timeZone, 'to');
  if (to <= from) throw new AppError('invalid_time', 'The range has to end after it starts.', { field: 'to' });
  if (to - from > 62 * DAY) throw new AppError('invalid_time', 'Ask for at most two months at a time.', { field: 'to' });
  let ids: string[] | undefined;
  if (payload.instrumentIds !== undefined && payload.instrumentIds !== null) {
    if (!Array.isArray(payload.instrumentIds) || payload.instrumentIds.some((x) => typeof x !== 'string')) throw new AppError('invalid_input', 'instrumentIds must be a list of ids.', { field: 'instrumentIds' });
    ids = payload.instrumentIds as string[];
  }
  const [bookings, instruments, people] = await Promise.all([
    store.bookingsInRange(labId, new Date(from).toISOString(), new Date(to).toISOString(), ids), store.listInstruments(labId), store.listPeople(labId),
  ]);
  const today = labDate(now.getTime(), lab.timeZone);
  const lead = lab.settings.reminderLeadDays;
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    timeZone: lab.timeZone,
    bookings: bookings.map((b) => withDerivedStatus(b, now)),
    instruments: (ids ? instruments.filter((i) => ids!.includes(i.id)) : instruments).map((i) => {
      const { health } = deriveHealth({ instrument: i, today, reminderLeadDays: lead });
      return { ...i, health, bookable: health !== 'locked' && health !== 'out_of_service' && health !== 'overdue' };
    }),
    people: people.map(({ id, name, role }) => ({ id, name, role })),
  };
}

export interface BookingOptions {
  people: Pick<Person, 'id' | 'name' | 'role' | 'accountId'>[];
  projects: { key: string; name: string }[];
  methods: Method[];
  /** The lab person for the signed-in user, when there is one. */
  me: string | null;
}

/** What the booking form needs next to the instruments: owners, project codes, methods with their default set points. */
export async function bookingOptions(store: Store, labId: LabId, accountId: string | null): Promise<BookingOptions> {
  await requireLab(store, labId);
  const [people, projects, methods] = await Promise.all([store.listPeople(labId), store.listProjects(labId), store.listMethods(labId)]);
  return {
    people: people.map(({ id, name, role, accountId: a }) => ({ id, name, role, accountId: a })),
    projects: projects.map(({ key, name }) => ({ key, name })),
    methods,
    me: accountId ? people.find((p) => p.accountId === accountId)?.id ?? null : null,
  };
}
