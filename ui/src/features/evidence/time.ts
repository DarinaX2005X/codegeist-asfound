// Instants (ISO with offset, as the domain stores them) <-> the lab's wall clock ("YYYY-MM-DDTHH:mm"), which is
// what the kit's object and its time helpers draw. Pure Intl, no library.

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    cache.set(tz, f);
  }
  return f;
}

function parts(ms: number, tz: string) {
  const o: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, mo: o.month, d: o.day, h: o.hour === 24 ? 0 : o.hour, mi: o.minute, s: o.second };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Wall clock in the lab zone, "YYYY-MM-DDTHH:mm". */
export function toLocal(iso: string, tz: string): string {
  const p = parts(Date.parse(iso), tz);
  return `${pad(p.y, 4)}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

export function localNow(tz: string, now = Date.now()): string {
  return toLocal(new Date(now).toISOString(), tz);
}

function offsetMs(ms: number, tz: string) {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-13 10:00" or "2026-12-13T10:00" in the lab zone -> ISO instant with the zone's offset, or null. */
export function fromLocal(local: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(wall).getUTCDate() !== d) return null;
  let ms = wall - offsetMs(wall, tz);
  ms = wall - offsetMs(ms, tz);
  const back = parts(ms, tz);
  if (back.h !== h || back.mi !== mi) return null; // skipped by a clock change
  const off = offsetMs(ms, tz) / 60000;
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** "2026-12-13T10:00" -> "2026-12-13 10:00" for a field the person edits. */
export const localForField = (local: string) => local.replace('T', ' ');

export const daysBetween = (aIso: string, bIso: string) => Math.round((Date.parse(bIso) - Date.parse(aIso)) / 86400000);
