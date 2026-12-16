import type { Booking, Instrument, Method, Person, Project } from '@domain/types';
import { labLocal } from '../board/model';

export type Asset = Instrument & { health: string; bookable: boolean };
export type Schedule = { instruments: Asset[]; bookings: Booking[]; timeZone: string };
export type Choices = {
  methods: Method[];
  projects: Pick<Project, 'key' | 'name'>[];
  people: Pick<Person, 'id' | 'name'>[];
  me: string | null;
};
export type Run = Booking & { localStart: string; localEnd: string; owner: string };
export const shift = (date: string, n: number) =>
  new Date(Date.parse(date + 'T12:00Z') + n * 86400000).toISOString().slice(0, 10);
export const monday = (date: string) => shift(date, -((new Date(date + 'T12:00Z').getUTCDay() + 6) % 7));
export const dayName = (date: string, month = false) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: month ? 'short' : undefined,
  });

export function toRuns(data: Schedule, choices: Choices) {
  const people = new Map(choices.people.map((p) => [p.id, p.name]));
  const indexed = new Map<string, Run[]>();
  for (const b of [...data.bookings].sort((a, b) => a.start.localeCompare(b.start))) {
    if (b.status === 'cancelled' || b.status === 'no_show') continue;
    const r = {
      ...b,
      localStart: labLocal(b.start, data.timeZone),
      localEnd: labLocal(b.end, data.timeZone),
      owner: people.get(b.ownerId) ?? b.ownerId,
    };
    const list = indexed.get(b.instrumentId) ?? [];
    list.push(r);
    indexed.set(b.instrumentId, list);
  }
  return indexed;
}
export const onDate = (runs: Run[], day: string) =>
  runs.filter((r) => r.localStart.slice(0, 10) <= day && r.localEnd > day + 'T00:00');
export const blocked = (i: Asset, day: string) =>
  i.status !== 'in_service'
    ? i.lockReason || (i.status === 'locked' ? 'Locked' : i.status === 'retired' ? 'Retired' : 'Out of service')
    : day > i.calibrationDue
      ? 'Calibration due ' + i.calibrationDue
      : '';
export function slot(day: string, runs: Run[], now: string) {
  let start = day + 'T09:00';
  // Round forward in the lab's civil time. The service resolves the date and checks DST and overlaps.
  if (now.startsWith(day) && now >= start) start = plus(now, 30 - (Number(now.slice(-2)) % 30));
  for (const r of runs) {
    if (r.localEnd <= start) continue;
    if (r.localStart >= plus(start, 60)) break;
    start = r.localEnd;
  }
  return { start, end: plus(start, 60) };
}
function plus(stamp: string, mins: number) {
  return new Date(Date.parse(stamp + 'Z') + mins * 60000).toISOString().slice(0, 16);
}
export function defaults(asset: Asset, method?: Method) {
  const points: Record<string, string> = {};
  for (const p of asset.parameters) {
    const req = method?.requirements.find(
      (r) =>
        r.parameterKey === p.key &&
        r.tolerance !== 'not_used' &&
        (!r.instrumentIds || r.instrumentIds.includes(asset.id)),
    );
    points[p.key] = String(req?.setPoint ?? '');
  }
  return points;
}
export type Interval = { start: string; end: string };
export function opening(date: string, runs: Run[], from: string, duration: number, now: string): Interval | undefined {
  if (!from || date < now.slice(0, 10)) return;
  let start = date + 'T' + from;
  if (start <= now) start = plus(now, 5 - (Number(now.slice(-2)) % 5));
  for (const r of runs) {
    if (r.localEnd <= start) continue;
    if (r.localStart >= plus(start, duration)) break;
    start = r.localEnd;
  }
  const end = plus(start, duration);
  if (end > shift(date, 1) + 'T00:00') return;
  return { start, end };
}
export function span(date: string, period: Interval) {
  const m = (s: string) =>
    s.slice(0, 10) < date ? 0 : s.slice(0, 10) > date ? 1440 : Number(s.slice(11, 13)) * 60 + Number(s.slice(-2));
  return { left: m(period.start) / 14.4 + '%', width: Math.max(0.45, (m(period.end) - m(period.start)) / 14.4) + '%' };
}
