import { getAtlassian } from '../adapters/atlassian/client';
import { getStore, type Store } from '../store';
import type { Instrument, Lab } from '../domain/types';
import { AppError, toResult } from '../domain/result';

export type Payload = Record<string, unknown>;
type Invocation = { principal?: { accountId?: string }; accountId?: string } & Record<string, unknown>;
export type Session = {
  accountId: string;
  invocation: Invocation;
  store: Store;
  lab: Lab;
  instruments: Instrument[];
  now: Date;
};
type View = { message: string; path: string; data: unknown };
type Result = { ok: boolean; message: string; data?: unknown; link?: string; lab?: string; timeZone?: string; code?: string };

export function text(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new AppError('invalid_input', `Give a valid ${field} (up to ${max} characters).`, { field });
  }
  return value.trim();
}
export function number(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new AppError('invalid_input', `Enter a number for ${field}.`, { field });
  return value;
}

export function match<T>(values: T[], query: unknown, what: string, id: (v:T) => string, label: (v:T) => string): T {
  const q = text(query, what).toLowerCase();
  let matches = values.filter(v => id(v).toLowerCase() === q);
  if (!matches.length) matches = values.filter(v => label(v).toLowerCase() === q);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new AppError('invalid_input', `Several records match. Choose one ${what} ID: ${matches.slice(0, 10).map(id).join(', ')}.`);
  if (!values.length) throw new AppError('not_found', `There are no ${what} records here. Open Asfound in Jira to load the lab.`);
  throw new AppError('not_found', `No matching ${what}. Available IDs include ${values.slice(0, 10).map(id).join(', ')}.`);
}
export const instrumentOf = (s: Session, p: Payload) => match(s.instruments, p.instrument, 'instrument', i => i.id, i => i.name);
export const parameterOf = (i: Instrument, p: Payload) => match(i.parameters, p.parameter, 'parameter', x => x.key, x => x.label);

async function appBase() {
  try {
    const { getAppContext } = await import('@forge/api');
    const { appAri, environmentAri } = getAppContext();
    const { json } = await getAtlassian().request<{ baseUrl?: string }>({
      product: 'jira', as: 'user', method: 'GET', path: '/rest/api/3/serverInfo',
    });
    if (json?.baseUrl && json.baseUrl.startsWith('https://')) {
      return `${new URL(json.baseUrl).origin}/jira/apps/${appAri.appId}/${environmentAri.environmentId}`;
    }
  } catch { /* No Forge runtime in local tests. A missing link never turns a confirmed write into a failure. */ }
}

async function selectLab(store: Store, choice: unknown, write: boolean) {
  if (choice != null && choice !== 'sample' && choice !== 'main') throw new AppError('invalid_input', 'Choose main or sample.');
  if (!choice && write) throw new AppError('invalid_input', 'Specify the lab for this change (main or sample).');
  if (choice) {
    const lab = await store.getLab(choice);
    if (!lab) throw new AppError('not_found', `The ${choice} lab has not been loaded. Open Asfound in Jira first.`);
    return { lab, instruments: await store.listInstruments(choice) };
  }
  const candidates = await Promise.all((['sample', 'main'] as const).map(async id => {
    const lab = await store.getLab(id);
    return lab ? { lab, instruments: await store.listInstruments(id) } : null;
  }));
  const [one, second] = candidates.filter(c => c && c.instruments.length);
  if (second) throw new AppError('invalid_input', 'Both labs have instruments. Which lab do you mean, main or sample?');
  if (!one) throw new AppError('not_found', 'Open Asfound in Jira and load the sample or import your instruments.');
  return one;
}

// The second argument comes from Forge. Never read an identity from LLM-provided inputs.
export function action(write: boolean, execute: (s: Session, p: Payload) => Promise<View>) {
  return async (p: Payload = {}, invocation: Invocation = {}): Promise<Result> => {
    try {
      const accountId = invocation?.principal?.accountId ?? invocation?.accountId;
      if (typeof accountId !== 'string' || !accountId.trim()) throw new AppError('forbidden', 'Sign in to Jira to use Lab desk.');
      if (!p || typeof p !== 'object') throw new AppError('invalid_input', 'Provide the action inputs.');
      if (write && p.confirmed !== true) throw new AppError('forbidden', 'Confirm the exact change and lab with the person first.');
      const store = await getStore();
      const { lab, instruments } = await selectLab(store, p.lab, write);
      const v = await execute({ store, accountId, invocation, instruments, lab, now: new Date() }, p);
      const url = await appBase();
      return { ok: true, message: v.message, data: v.data, lab: lab.id, timeZone: lab.timeZone,
        ...(url ? { link: url + v.path + '?lab=' + lab.id } : {}) };
    } catch (error) {
      const res = toResult(error, 'lab-desk-' + Date.now().toString(36));
      if (!res.ok) {
        const { code, message } = res.error;
        if (code === 'internal') console.error('[Lab desk]', res.error.ref, 'unexpected action error');
        return { ok: false, code, message,
          ...(code === 'overlap' ? { data: res.error.details } : {}) };
      }
      return { ok: false, message: 'Please review the latest record before retrying.' };
    }
  };
}
