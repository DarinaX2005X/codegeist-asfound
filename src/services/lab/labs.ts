// The lab records of this installation: the customer's own lab ('main') is created on first use, the sample lab
// ('sample') only by loadSample. Integration settings (Jira project, service desk, Confluence space) are one set per site;
// the sample lab mirrors the main lab's so a deviation opened from the sample really creates issues on the site.
import { AppError } from '../../domain/result';
import type { Lab, LabId, LabSettings, Person } from '../../domain/types';
import type { Store } from '../../store/store';
import { getAtlassian, path, type AtlassianClient } from '../../adapters/atlassian/client';
import { isValidTimeZone } from './tz';

export const DEFAULT_REMINDER_LEAD_DAYS = 14;

/** Setup progress lives next to the settings in the same JSON column; it never reaches the UI inside `settings`. */
export interface StoredSettings extends LabSettings { setup?: unknown }

export function publicSettings(s: StoredSettings): LabSettings {
  const { setup: _setup, ...rest } = s;
  return rest;
}

export const INTEGRATION_FIELDS = [
  'jiraProjectId', 'jiraProjectKey', 'issueTypeId', 'serviceDeskId', 'serviceDeskProjectKey', 'requestTypeId', 'confluenceSpaceId', 'confluenceSpaceKey', 'auditParentPageId',
] as const satisfies readonly (keyof LabSettings)[];

/** The Jira user's own time zone is the best default for a lab that has not said where it is. */
async function defaultTimeZone(client: AtlassianClient): Promise<string> {
  try {
    const r = await client.request<{ timeZone?: string }>({ product: 'jira', as: 'user', method: 'GET', path: path`/rest/api/3/myself` });
    if (r.status === 200 && isValidTimeZone(r.json?.timeZone)) return r.json!.timeZone!;
  } catch { /* fall through */ }
  return 'UTC';
}

let creating: Promise<Lab> | null = null;

/** The main lab, created on first use. Safe to call from several requests at once. */
export async function ensureMainLab(store: Store, client: AtlassianClient = getAtlassian()): Promise<Lab> {
  const existing = await store.getLab('main');
  if (existing) return existing;
  if (!creating) {
    creating = (async () => {
      const again = await store.getLab('main');
      if (again) return again;
      const lab: Lab = { id: 'main', name: 'My lab', timeZone: await defaultTimeZone(client), isSample: false, settings: { reminderLeadDays: DEFAULT_REMINDER_LEAD_DAYS }, rowVersion: 1 };
      await store.upsertLab(lab);
      return (await store.getLab('main')) ?? lab;
    })().finally(() => { creating = null; });
  }
  return creating;
}

/** The lab a call refers to. The sample lab must have been loaded. */
export async function requireLab(store: Store, labId: LabId, client?: AtlassianClient): Promise<Lab> {
  if (labId === 'main') return ensureMainLab(store, client);
  const lab = await store.getLab(labId);
  if (!lab) throw new AppError('not_found', 'The sample lab is not loaded. Load it from the welcome page first.');
  return lab;
}

/** Copies the main lab's Jira, service desk and Confluence choices into the sample lab where the sample has none. */
export async function syncIntegrationSettings(store: Store): Promise<void> {
  const main = await store.getLab('main');
  const sample = await store.getLab('sample');
  if (!main || !sample) return;
  const from = publicSettings(main.settings as StoredSettings);
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = (await store.getLab('sample'))!;
    const next: StoredSettings = { ...(cur.settings as StoredSettings) };
    let changed = false;
    for (const f of INTEGRATION_FIELDS) {
      if (from[f] !== undefined && next[f] !== from[f]) { (next as unknown as Record<string, unknown>)[f] = from[f]; changed = true; }
    }
    if (!changed) return;
    if (await store.updateLabSettings('sample', next, cur.rowVersion)) return;
  }
}

/**
 * Saves a change to a lab's settings (read, merge, version-checked write, retry on a concurrent change). The `setup` progress
 * and any key the patch does not mention are kept.
 */
export async function patchSettings(store: Store, labId: LabId, patch: (current: StoredSettings) => StoredSettings): Promise<Lab> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const lab = await store.getLab(labId);
    if (!lab) throw new AppError('not_found', 'This lab does not exist.');
    const next = patch({ ...(lab.settings as StoredSettings) });
    const saved = await store.updateLabSettings(labId, next, lab.rowVersion);
    if (saved) return saved;
  }
  throw new AppError('stale', 'The settings changed while they were being saved. Try again.', { retryable: true });
}

export async function peopleOf(store: Store, labId: LabId): Promise<Person[]> {
  return store.listPeople(labId);
}
