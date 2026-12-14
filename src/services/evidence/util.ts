// Small helpers shared by the evidence and deviation services.
import { createHash } from 'node:crypto';

export const ms = (iso: string) => Date.parse(iso);
export const nowIso = () => new Date().toISOString();
export const FAR_FUTURE = '2100-01-01T00:00:00.000Z';

/** Stable short id from parts: the same input always gives the same id (idempotent inserts). */
export function stableId(prefix: string, ...parts: (string | number | null | undefined)[]): string {
  const h = createHash('sha1').update(parts.map((p) => String(p ?? '')).join('\u0001')).digest('hex').slice(0, 20);
  return `${prefix}-${h}`;
}

/** Canonical JSON (sorted keys) for comparing records. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** True for a duplicate-key failure from Forge SQL or MemoryStore. */
export function isDuplicate(e: unknown): boolean {
  const m = e instanceof Error ? `${e.message} ${(e as { code?: string }).code ?? ''}` : String(e);
  return /duplicate|ER_DUP_ENTRY|1062/i.test(m);
}

export const sleep = (msec: number) => new Promise((r) => setTimeout(r, msec));
