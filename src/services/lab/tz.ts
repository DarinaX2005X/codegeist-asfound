// Lab time zone helpers. Everything the person reads (dates, due days, booking times) is in the lab's IANA zone;
// everything stored is an instant. Pure, uses Intl only, so it runs in Forge, in tests and in the browser.

const formatters = new Map<string, Intl.DateTimeFormat>();
function parts(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

export interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

/** The wall clock in `tz` at the instant `ms`. */
export function localParts(ms: number, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of parts(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return { year: out.year, month: out.month, day: out.day, hour: out.hour === 24 ? 0 : out.hour, minute: out.minute, second: out.second };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** YYYY-MM-DD in the lab zone at the instant. */
export function labDate(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Offset of `tz` from UTC at the instant, in milliseconds (positive east of Greenwich). */
export function offsetAt(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export type LocalResolution =
  | { kind: 'ok'; ms: number }
  | { kind: 'gap' }          // the wall clock time does not exist (clocks jumped forward)
  | { kind: 'invalid' };

/**
 * Turns a wall-clock time in `tz` (no offset) into an instant. A time that happens twice (clocks go back) resolves to its first
 * occurrence; a time skipped by the spring change is reported as a gap.
 */
export function resolveLocal(local: string, tz: string): LocalResolution {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(local.trim());
  if (!m) return { kind: 'invalid' };
  const [y, mo, d, h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return { kind: 'invalid' };
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  if (new Date(wall).getUTCMonth() !== mo - 1) return { kind: 'invalid' }; // 31 February
  const offsets = new Set([offsetAt(wall - 86400e3, tz), offsetAt(wall + 86400e3, tz)]);
  const hits: number[] = [];
  for (const off of offsets) {
    const t = wall - off;
    const lp = localParts(t, tz);
    if (Date.UTC(lp.year, lp.month - 1, lp.day, lp.hour, lp.minute, lp.second) === wall) hits.push(t);
  }
  if (hits.length === 0) return { kind: 'gap' };
  return { kind: 'ok', ms: Math.min(...hits) };
}

/** Instant of a lab-zone date at 00:00 (the start of that calendar day). */
export function startOfLabDay(date: string, tz: string): number | null {
  const r = resolveLocal(`${date}T00:00:00`, tz);
  if (r.kind === 'ok') return r.ms;
  if (r.kind === 'gap') { // zones whose change happens at midnight: the day starts at the first existing minute
    const r2 = resolveLocal(`${date}T01:00:00`, tz);
    return r2.kind === 'ok' ? r2.ms - 3600e3 : null;
  }
  return null;
}

/** Whole days from date a to date b (YYYY-MM-DD each), negative when b is earlier. */
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400e3);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 Dec 2026" from YYYY-MM-DD. */
export function humanDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "15 Dec 2026, 09:00" in the lab zone for an instant. */
export function humanDateTime(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${pad(p.hour)}:${pad(p.minute)}`;
}

/** "09:00" in the lab zone. */
export function humanTime(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}
