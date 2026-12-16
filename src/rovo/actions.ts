// Lab desk offers all seven actions. The MCP module exposes the three reads only.
import { action, instrumentOf, parameterOf, match, number, text, type Payload, type Session } from './context';
import { AppError } from '../domain/result';
import { createBooking, nextFreeSlot, parseInstant } from '../services/booking/bookings';
import { deriveHealth, lastGoodEvidence, pendingVisit } from '../services/board/health';
import { labDate, humanDateTime } from '../services/lab/tz';
import { recordEvidence } from '../services/evidence/record';
import { dueList } from '../triggers/due-sweep';
import { impactSummary } from './impact';
export { showImpact, openDeviation, recordDisposition } from './impact';

function time(s: Session, raw: unknown, field: string) {
  const value = text(raw, field, 50);
  const date = value.slice(0, 10);
  const t = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== date || !/^\d{4}-\d\d-\d\d[T ](?:[01]\d|2[0-3]):/.test(value)) {
    throw new AppError('invalid_time', 'Use an ISO date and time, for example 2026-12-15T09:00.');
  }
  return parseInstant(value, s.lab.timeZone, field);
}
function slot(s: Session, p: Payload, checking = false) {
  const start = checking && p.start == null ? Math.ceil(s.now.getTime() / 60_000) * 60_000 : time(s, p.start, 'start');
  const minutes = checking && p.durationMinutes == null ? 60 : number(p.durationMinutes, 'durationMinutes');
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 14 * 1440) throw new AppError('invalid_time', 'Use a whole number of minutes from 5 to 20,160.');
  const finish = start + minutes * 60_000;
  return { start: new Date(start).toISOString(), end: new Date(finish).toISOString(), minutes, at: start };
}

export const instrumentStatus = action(false, async (s, p) => {
  const ins = instrumentOf(s, p);
  const { lab, store, now } = s;
  const { start, end, minutes, at } = slot(s, p, true);
  const today = labDate(now.getTime(), lab.timeZone);
  const date = labDate(at, lab.timeZone);
  const [evidence, bookings] = await Promise.all([
    store.listEvidence(lab.id, ins.id), store.bookingsInRange(lab.id, start, end),
  ]);
  const busy = new Set(bookings.filter(b => (b.status === 'booked' || b.status === 'completed')
    && Date.parse(b.start) < Date.parse(end) && Date.parse(b.end) > at).map(b => b.instrumentId));
  const { health } = deriveHealth({ instrument: ins, today, reminderLeadDays: lab.settings.reminderLeadDays, evidence });
  const eligible = ins.status === 'in_service' && ins.calibrationDue >= date;
  const available = eligible && !busy.has(ins.id);
  const reason = ins.status !== 'in_service' ? ins.lockReason || ins.status.replaceAll('_', ' ')
    : !eligible ? 'calibration due ' + ins.calibrationDue : busy.has(ins.id) ? 'already booked' : null;
  const alternatives = available ? [] : s.instruments.filter(i => i.kind === ins.kind && i.id !== ins.id &&
    i.status === 'in_service' && i.calibrationDue >= date && !busy.has(i.id)).slice(0, 5).map(i => ({ id: i.id, location: i.location }));
  const free = eligible ? await nextFreeSlot(store, lab.id, ins, at, minutes * 60_000) : null;
  const next = free && labDate(Date.parse(free.start), lab.timeZone) <= ins.calibrationDue ? free : null;
  const visit = pendingVisit(evidence);
  return { message: `${ins.id} is ${available ? 'free' : 'unavailable'} for ${minutes} minutes from ${humanDateTime(at, lab.timeZone)} (${lab.timeZone})${reason ? ' — ' + reason : ''}.`,
    path: '/instrument/' + encodeURIComponent(ins.id),
    data: { today, instrument: ins.id, location: ins.location, health, lock: ins.lockReason, calibrationDue: ins.calibrationDue,
      maintenanceDue: ins.maintenanceDue, available, start, end, nextFree: next, alternatives, parameters: ins.parameters,
      pendingVisitAt: visit?.measuredAt ?? null, lastGood: lastGoodEvidence(ins, evidence, now.toISOString()) } };
});

export const whatsDue = action(false, async ({ store, lab, instruments, now }, p) => {
  const horizon = p.withinDays == null ? 14 : number(p.withinDays, 'withinDays');
  if (!Number.isInteger(horizon) || horizon < 0 || horizon > 365) throw new AppError('invalid_input', 'Use a whole number of days from 0 to 365.');
  const due = await dueList(store, lab, instruments, now, horizon);
  const overdue = due.filter(d => d.daysLeft < 0).length;
  return { path: '/board', message: `${overdue} overdue, ${due.length - overdue} due within ${horizon} days.`,
    data: { today: labDate(now.getTime(), lab.timeZone), overdue, due: due.slice(0, 100), omitted: Math.max(0, due.length - 100) } };
});

export const bookInstrument = action(true, async (s, p) => {
  const ins = instrumentOf(s, p);
  const { lab, store, accountId, now } = s;
  const { start, end, at } = slot(s, p);
  if (at < now.getTime()) throw new AppError('invalid_time', 'Choose a future slot. Use Asfound in Jira for the historical run log.');
  const projectKey = text(p.project, 'project', 32);
  const project = (await store.listProjects(lab.id)).find(x => x.key.toLowerCase() === projectKey.toLowerCase());
  const method = p.method ? match(await store.listMethods(lab.id), p.method, 'method', m => m.id, m => m.name) : null;
  const { booking, deduplicated } = await createBooking(store, lab.id, {
    instrumentId: ins.id, projectKey: project?.key ?? projectKey, methodId: method?.id ?? null, start, end, samples: p.samples,
  }, { accountId, now, source: 'rovo' });
  return { path: '/calendar', message: deduplicated ? 'You already have this slot. The original booking is unchanged.'
    : `Booked ${ins.id} from ${humanDateTime(at, lab.timeZone)} to ${humanDateTime(Date.parse(end), lab.timeZone)} (${lab.timeZone}).`,
    data: { bookingId: booking.id, instrument: ins.id, project: booking.projectKey, method: booking.methodId, start, end, samples: booking.samples, deduplicated } };
});

export const reportResult = action(true, async (s, p) => {
  const ins = instrumentOf(s, p);
  const param = parameterOf(ins, p);
  const point = p.point == null ? (param.points.length === 1 ? param.points[0] : null) : number(p.point, 'point');
  const asFoundError = number(p.asFoundError, 'asFoundError');
  const measuredAt = new Date(time(s, p.measuredAt, 'measurement')).toISOString();
  const prior = (await s.store.listEvidence(s.lab.id, ins.id))
    .find(e => e.kind === 'calibration' && Date.parse(e.measuredAt) === Date.parse(measuredAt));
  // Only this point was observed. Never treat the other points as passing.
  const result = await recordEvidence(s.store, s.lab.id, { instrumentId: ins.id, kind: 'calibration', measuredAt, visitId: prior?.id,
    covers: [{ parameterKey: param.key, points: point == null ? null : [point] }],
    results: [{ parameterKey: param.key, point, asFoundError }] }, s.accountId, s.now.toISOString());
  if (!result.assessment) {
    return { path: '/instrument/' + encodeURIComponent(ins.id), message: result.message || 'Passing result recorded.',
      data: { eventId: result.event.id, duplicate: !!result.duplicate, unlocked: result.unlocked ?? [] } };
  }
  const summary = await impactSummary(s, result.assessment);
  return { ...summary, message: (result.duplicate ? 'Already recorded. ' : 'Recorded. ') + summary.message + ' This action does not open a deviation.' };
});
