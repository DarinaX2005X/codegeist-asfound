// Number, unit and time formatting for the report. Pure; follows DESIGN: en-GB dates, 24-hour time, true minus,
// a thin space between a value and its unit.

export const THIN = ' ';
export const MINUS = '−';

/** Fixed-decimals text without float noise: 1.4000000001 -> "1.4". Keeps at least `min` decimals, at most 3. */
export function dec(v: number, min = 1): string {
  const rounded = Math.round(v * 1000) / 1000;
  const s = String(Math.abs(rounded));
  const [, frac = ''] = s.split('.');
  return Math.abs(rounded).toFixed(Math.max(min, frac.length));
}

export function signed(v: number, min = 1): string {
  if (v === 0) return dec(0, min);
  return `${v < 0 ? MINUS : '+'}${dec(v, min)}`;
}

/** A set point or a point label: "40", "0.5". No forced decimals. */
export function plain(v: number): string {
  return String(Math.round(v * 1000) / 1000);
}

export const withUnit = (text: string, unit: string): string => (unit ? `${text}${THIN}${unit}` : text);
export const signedU = (v: number, unit: string, min = 1) => withUnit(signed(v, min), unit);
export const plusMinusU = (v: number, unit: string, min = 1) => withUnit(`±${dec(v, min)}`, unit);
export const plainU = (v: number, unit: string) => withUnit(plain(v), unit);

const partsCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tz}|${JSON.stringify(opts)}`;
  let f = partsCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts });
    partsCache.set(key, f);
  }
  return f;
}

function parts(ms: number, tz: string) {
  const out: Record<string, string> = {};
  for (const p of formatter(tz, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) {
    out[p.type] = p.value;
  }
  return out;
}

export const ms = (iso: string): number => Date.parse(iso);

/** "5 Dec 2026, 11:30" in the lab time zone. */
export function dateTime(iso: string, tz: string): string {
  const p = parts(ms(iso), tz);
  return `${Number(p.day)} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** "5 Dec 2026". */
export function date(iso: string, tz: string): string {
  const p = parts(ms(iso), tz);
  return `${Number(p.day)} ${p.month} ${p.year}`;
}

/** "5 Dec" for chart axes. */
export function dayMonth(msValue: number, tz: string): string {
  const p = parts(msValue, tz);
  return `${Number(p.day)} ${p.month}`;
}

export function clock(iso: string, tz: string): string {
  const p = parts(ms(iso), tz);
  return `${p.hour}:${p.minute}`;
}

/** Start of the lab-local day that contains `msValue` (off by at most the DST shift on change days). */
export function localMidnight(msValue: number, tz: string): number {
  const p = parts(msValue, tz);
  return msValue - ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000;
}

/** "8 days", "1 day", "5 hours". */
export function span(fromIso: string, toIso: string): string {
  const h = (ms(toIso) - ms(fromIso)) / 3600e3;
  if (h < 48) {
    const n = Math.max(1, Math.round(h));
    return `${n} ${n === 1 ? 'hour' : 'hours'}`;
  }
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? 'day' : 'days'}`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
