// Resolver registry. Each area owns one file `src/resolvers/<area>.ts` exporting `definitions`; nobody edits this index.
// Every handler gets the trusted account id from the Forge context (never from the payload), the lab id checked against
// the two allowed labs, and its result wrapped in the one Result shape (src/domain/result.ts).
import Resolver from '@forge/resolver';
import type { LabId } from '../domain/types';
import { AppError, ok, toResult, type Result } from '../domain/result';
import { getStore } from '../store';
import { definitions as audit } from './audit';
import { definitions as board } from './board';
import { definitions as bookings } from './bookings';
import { definitions as deviation } from './deviation';
import { definitions as evidence } from './evidence';
import { definitions as importing } from './import';
import { definitions as issue } from './issue';
import { definitions as lab } from './lab';
import { definitions as rovo } from './rovo';
import { definitions as settings } from './settings';

export interface Call<P = Record<string, unknown>> {
  payload: P;
  accountId: string | null;
  labId: LabId;
  /** Forge context: extension (issue, content), moduleKey, environmentType, installContext. */
  context: Record<string, unknown> & { extension?: Record<string, unknown>; moduleKey?: string; environmentType?: string };
}
export type Handler = (call: Call<any>) => Promise<unknown> | unknown;
export type Definitions = Record<string, Handler>;

const areas: Record<string, Definitions> = { audit, board, bookings, deviation, evidence, import: importing, issue, lab, rovo, settings };

const core: Definitions = {
  'app.info': ({ context, accountId }) => ({
    environmentType: context.environmentType ?? null,
    moduleKey: context.moduleKey ?? null,
    signedIn: !!accountId,
  }),
};

export const registry: Definitions = (() => {
  const all: Definitions = { ...core };
  for (const [area, defs] of Object.entries(areas)) {
    for (const key of Object.keys(defs)) {
      if (all[key]) throw new Error(`Resolver key ${key} is defined twice (area ${area})`);
      all[key] = defs[key];
    }
  }
  return all;
})();

export function labIdFrom(payload: unknown): LabId {
  const v = (payload as { labId?: unknown } | undefined)?.labId;
  if (v === undefined || v === 'main') return 'main';
  if (v === 'sample') return 'sample';
  throw new AppError('invalid_input', 'Unknown lab.', { field: 'labId' });
}

/** Runs one registered handler with the shared rules. Exported for the judge path and tests (no Forge runtime needed). */
export async function dispatch(key: string, payload: unknown, context: Call['context'], accountId: string | null): Promise<Result<unknown>> {
  const ref = `${key}:${Date.now().toString(36)}`;
  try {
    const handler = registry[key];
    if (!handler) throw new AppError('not_built', `"${key}" is not built yet.`);
    await getStore(); // schema ready before any handler runs
    const data = await handler({ payload: (payload ?? {}) as Record<string, unknown>, accountId, labId: labIdFrom(payload), context });
    return ok(data);
  } catch (e) {
    console.error(`[resolver] ${ref}`, e instanceof Error ? e.stack ?? e.message : e);
    return toResult(e, ref);
  }
}

/** Every key of the UI ↔ backend contract (PLAN). Keys without a handler yet answer `not_built` instead of a Forge error. */
export const CONTRACT_KEYS = [
  'lab.get', 'lab.loadSample', 'lab.resetSample', 'settings.options', 'settings.save', 'board.list', 'instrument.get',
  'bookings.range', 'bookings.create', 'bookings.cancel', 'evidence.record', 'impact.inputs', 'deviation.open',
  'deviation.advance', 'deviation.retry', 'deviation.get', 'deviation.list', 'deviation.dispose', 'deviation.close',
  'issue.context', 'import.csv', 'import.assets', 'audit.publish',
];

const resolver = new Resolver();
for (const key of new Set([...Object.keys(registry), ...CONTRACT_KEYS])) {
  resolver.define(key, ({ payload, context }: { payload: unknown; context: Call['context'] & { accountId?: string } }) =>
    dispatch(key, payload, context, context.accountId ?? null));
}

export const handler = resolver.getDefinitions();
