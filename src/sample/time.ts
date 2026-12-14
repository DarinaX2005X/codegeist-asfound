// Lab clock for the sample lab: every date is an offset from T, the load day, in the lab's time zone (SAMPLE-LAB.md section 1).
// A day is an integer (days since 1970-01-01 of the local calendar date), so day arithmetic never meets a daylight saving change;
// only the final timestamp is converted to an ISO string with the real offset of that day.

export const LAB_TIME_ZONE = 'America/New_York';

const DAY_MS = 86_400_000;

export function toDate(now: Date | string | number): Date {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) throw new Error(`Not a valid load time: ${String(now)}`);
  return d;
}

function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?/.exec(label);
  if (!m || !m[1]) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

function localDayNumber(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(get('year'), get('month') - 1, get('day')) / DAY_MS;
}

export function hm(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const pad = (n: number) => String(n).padStart(2, '0');

export class LabClock {
  /** T as a day number. */
  readonly today: number;
  constructor(now: Date | string | number, readonly timeZone: string = LAB_TIME_ZONE) {
    this.today = localDayNumber(toDate(now), timeZone);
  }

  day(offset: number): number { return this.today + offset; }
  /** 0 = Sunday ... 6 = Saturday. */
  weekday(day: number): number { return new Date(day * DAY_MS).getUTCDay(); }
  isWeekend(day: number): boolean { const w = this.weekday(day); return w === 0 || w === 6; }
  /** YYYY-MM-DD of a day. */
  ymd(day: number): string {
    const d = new Date(day * DAY_MS);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  /**
   * The weekday a calendar offset lands on (SAMPLE-LAB section 1): a weekend date moves to the nearest weekday.
   * Past dates never move onto or after T (a Sunday whose Monday is T goes back to Friday); future dates move to Monday; T itself stays.
   */
  workDay(offset: number): number {
    const d = this.today + offset;
    if (offset === 0) return d;
    const w = this.weekday(d);
    if (w === 6) return offset < 0 ? d - 1 : d + 2;
    if (w === 0) {
      if (offset < 0) return d + 1 <= this.today - 1 ? d + 1 : d - 2;
      return d + 1;
    }
    return d;
  }
  prevWeekday(day: number): number { let d = day - 1; while (this.isWeekend(d)) d--; return d; }
  nextWeekday(day: number): number { let d = day + 1; while (this.isWeekend(d)) d++; return d; }
  weekdayOnOrBefore(day: number): number { let d = day; while (this.isWeekend(d)) d--; return d; }
  weekdayOnOrAfter(day: number): number { let d = day; while (this.isWeekend(d)) d++; return d; }

  /** ISO 8601 with the zone offset for `minutes` after midnight of a day (minutes may exceed 1440 or be negative). */
  iso(day: number, minutes: number): string {
    const base = day * DAY_MS + minutes * 60_000; // wall clock read as UTC
    let utc = base - zoneOffsetMinutes(new Date(base), this.timeZone) * 60_000;
    const off = zoneOffsetMinutes(new Date(utc), this.timeZone);
    utc = base - off * 60_000;
    const wall = new Date(base);
    const sign = off < 0 ? '-' : '+';
    const a = Math.abs(off);
    return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }
  /** Literal calendar offset, no weekend rule. */
  at(offset: number, hhmm: string): string { return this.iso(this.today + offset, hm(hhmm)); }
  /** Weekend rule applied. */
  work(offset: number, hhmm: string): string { return this.iso(this.workDay(offset), hm(hhmm)); }
}
