// Settings: the lists the person may pick from (only what this user can use, each unavailable one with its reason),
// the defaults the app proposes, and the version-checked save.
import { AppError } from '../../domain/result';
import type { Lab, LabId, LabSettings } from '../../domain/types';
import type { Store } from '../../store/store';
import { getAtlassian, path, type AtlassianClient } from '../../adapters/atlassian/client';
import { publicSettings, requireLab, syncIntegrationSettings, type StoredSettings } from './labs';
import { clearSiteChecks } from './checks';
import { isValidTimeZone } from './tz';
import { SETUP_NAMES, unusableFields } from './site-setup';

export interface Option { id: string; key?: string; name: string; usable: boolean; reason?: string; hint?: string }

export interface SettingsOptions {
  projects: Option[];
  issueTypes: Option[];
  serviceDesks: Option[];
  requestTypes: Option[];
  spaces: Option[];
  /** What the app would choose for every empty setting, shown for confirmation. */
  suggested: Partial<LabSettings>;
  /** Settings that are still empty after the suggestions, with where to fix them. */
  missing: { field: keyof LabSettings; message: string }[];
  /** A list that could not be loaded, with the reason. */
  problems: Partial<Record<'projects' | 'issueTypes' | 'serviceDesks' | 'requestTypes' | 'spaces', string>>;
}

const asUser = <T>(client: AtlassianClient, product: 'jira' | 'confluence', p: string) => client.request<T>({ product, as: 'user', method: 'GET', path: p });

export async function settingsOptions(store: Store, labId: LabId, payload: { projectId?: unknown; serviceDeskId?: unknown }, client: AtlassianClient = getAtlassian()): Promise<SettingsOptions> {
  const lab = await requireLab(store, labId, client);
  const s = publicSettings(lab.settings as StoredSettings);
  const problems: SettingsOptions['problems'] = {};
  const wantProject = typeof payload.projectId === 'string' ? payload.projectId : s.jiraProjectId;
  const wantDesk = typeof payload.serviceDeskId === 'string' ? payload.serviceDeskId : s.serviceDeskId;

  const projects = (async (): Promise<Option[]> => {
    const r = await asUser<any>(client, 'jira', '/rest/api/3/project/search?maxResults=100&action=create&orderBy=name');
    if (r.status !== 200) { problems.projects = 'Jira projects could not be loaded.'; return []; }
    return (r.json?.values ?? []).map((p: any): Option => {
      const desk = p.projectTypeKey === 'service_desk';
      return {
        id: String(p.id), key: String(p.key), name: String(p.name), usable: !desk,
        ...(desk ? { reason: 'This is a service project. Deviation issues go into a software or business project.' } : {}),
        ...(p.key === SETUP_NAMES.project.key ? { hint: 'Created by Asfound' } : {}),
      };
    });
  })();
  const issueTypes = (async (): Promise<Option[]> => {
    if (!wantProject) return [];
    const r = await asUser<any>(client, 'jira', path`/rest/api/3/issue/createmeta/${wantProject}/issuetypes`);
    if (r.status !== 200) { problems.issueTypes = 'The issue types of this project could not be loaded. You may not be allowed to create issues in it.'; return []; }
    return (r.json?.issueTypes ?? r.json?.values ?? []).map((t: any): Option => (
      t.subtask ? { id: String(t.id), name: String(t.name), usable: false, reason: 'A sub-task needs a parent issue.' } : { id: String(t.id), name: String(t.name), usable: true }));
  })();
  const serviceDesks = (async (): Promise<Option[]> => {
    const r = await asUser<any>(client, 'jira', '/rest/servicedeskapi/servicedesk?limit=100');
    if (r.status !== 200) { problems.serviceDesks = 'Service desks could not be loaded. Jira Service Management may not be on this site.'; return []; }
    return (r.json?.values ?? []).map((d: any): Option => ({
      id: String(d.id), key: String(d.projectKey), name: String(d.projectName), usable: true,
      ...(d.projectKey === SETUP_NAMES.serviceDesk.key ? { hint: 'Created by Asfound' } : {}),
    }));
  })();
  const requestTypes = (async (): Promise<Option[]> => {
    if (!wantDesk) return [];
    const r = await asUser<any>(client, 'jira', path`/rest/servicedeskapi/servicedesk/${wantDesk}/requesttype?limit=100`);
    if (r.status !== 200) { problems.requestTypes = 'The request types of this service desk could not be loaded.'; return []; }
    const types: any[] = (r.json?.values ?? []).slice(0, 40);
    return Promise.all(types.map(async (t): Promise<Option> => {
      const f = await asUser<any>(client, 'jira', path`/rest/servicedeskapi/servicedesk/${wantDesk}/requesttype/${t.id}/field`);
      if (f.status !== 200) return { id: String(t.id), name: String(t.name), usable: false, reason: 'Its fields could not be read.' };
      const extra = unusableFields(f.json?.requestTypeFields ?? []);
      return extra.length
        ? { id: String(t.id), name: String(t.name), usable: false, reason: `It requires ${extra.join(', ')}, which a deviation cannot fill. Only summary and description are filled.` }
        : { id: String(t.id), name: String(t.name), usable: true };
    }));
  })();
  const spaces = (async (): Promise<Option[]> => {
    try {
      const r = await asUser<any>(client, 'confluence', '/wiki/api/v2/spaces?limit=100&status=current');
      if (r.status !== 200) { problems.spaces = 'Confluence is not connected to this site, so there are no spaces to pick. Install Asfound in Confluence too.'; return []; }
      return (r.json?.results ?? []).filter((x: any) => x.type !== 'personal').map((x: any): Option => ({
        id: String(x.id), key: String(x.key), name: String(x.name), usable: true,
        ...(x.key === SETUP_NAMES.space.key ? { hint: 'Created by Asfound' } : {}),
      }));
    } catch {
      problems.spaces = 'Confluence is not connected to this site, so there are no spaces to pick. Install Asfound in Confluence too.';
      return [];
    }
  })();
  const [pl, il, dl, rl, sl] = await Promise.all([projects, issueTypes, serviceDesks, requestTypes, spaces]);

  const suggested: Partial<LabSettings> = {};
  const missing: SettingsOptions['missing'] = [];
  const firstUsable = (list: Option[], prefer: (o: Option) => boolean) => list.find((o) => o.usable && prefer(o)) ?? undefined;
  if (!s.jiraProjectId) {
    const p = firstUsable(pl, (o) => o.key === SETUP_NAMES.project.key) ?? firstUsable(pl, () => true);
    if (p) Object.assign(suggested, { jiraProjectId: p.id, jiraProjectKey: p.key });
  }
  if (!s.issueTypeId) {
    const it = firstUsable(il, (o) => /^task$/i.test(o.name)) ?? firstUsable(il, () => true);
    if (it) suggested.issueTypeId = it.id;
  }
  if (!s.serviceDeskId) {
    // Other teams' service desks are never chosen for the person: only the one this app created.
    const d = firstUsable(dl, (o) => o.key === SETUP_NAMES.serviceDesk.key);
    if (d) Object.assign(suggested, { serviceDeskId: d.id, serviceDeskProjectKey: d.key });
  }
  if (!s.requestTypeId) {
    const rt = firstUsable(rl, (o) => /request hardware repair/i.test(o.name)) ?? firstUsable(rl, (o) => /broken hardware/i.test(o.name));
    if (rt) suggested.requestTypeId = rt.id;
  }
  if (!s.confluenceSpaceId) {
    const sp = firstUsable(sl, (o) => o.key === SETUP_NAMES.space.key);
    if (sp) Object.assign(suggested, { confluenceSpaceId: sp.id, confluenceSpaceKey: sp.key });
  }
  const has = (f: keyof LabSettings) => s[f] !== undefined || suggested[f] !== undefined;
  if (!has('jiraProjectId')) missing.push({ field: 'jiraProjectId', message: 'No Jira project for deviation issues. Run "Set up Asfound on this site" or pick a project.' });
  if (!has('issueTypeId') && has('jiraProjectId')) missing.push({ field: 'issueTypeId', message: 'No issue type chosen for the owner issues.' });
  if (!has('serviceDeskId')) missing.push({ field: 'serviceDeskId', message: 'No service desk for repair requests. Run "Set up Asfound on this site" or pick one. The deviation still opens without it.' });
  if (!has('requestTypeId') && has('serviceDeskId')) missing.push({ field: 'requestTypeId', message: 'No request type chosen for repairs.' });
  if (!has('confluenceSpaceId')) missing.push({ field: 'confluenceSpaceId', message: problems.spaces ?? 'No Confluence space for impact reports.' });
  return { projects: pl, issueTypes: il, serviceDesks: dl, requestTypes: rl, spaces: sl, suggested, missing, problems };
}

// ---------------------------------------------------------------- save

const TEXT_FIELDS = ['jiraProjectId', 'jiraProjectKey', 'issueTypeId', 'serviceDeskId', 'serviceDeskProjectKey', 'requestTypeId', 'confluenceSpaceId', 'confluenceSpaceKey', 'auditParentPageId'] as const;

export interface SaveSettingsResult { settings: LabSettings; lab: Pick<Lab, 'id' | 'name' | 'timeZone' | 'rowVersion'> }

export async function saveSettings(store: Store, labId: LabId, payload: { settings?: unknown; expectedVersion?: unknown; timeZone?: unknown; name?: unknown }, client: AtlassianClient = getAtlassian()): Promise<SaveSettingsResult> {
  const lab = await requireLab(store, labId, client);
  if (typeof payload.expectedVersion !== 'number') throw new AppError('invalid_input', 'The settings version is missing. Reload the page and try again.', { field: 'expectedVersion' });
  if (!payload.settings || typeof payload.settings !== 'object') throw new AppError('invalid_input', 'No settings were sent.', { field: 'settings' });
  const input = payload.settings as Record<string, unknown>;
  const current = publicSettings(lab.settings as StoredSettings);
  const next: LabSettings = { ...current };

  const lead = input.reminderLeadDays === undefined ? current.reminderLeadDays : Number(input.reminderLeadDays);
  if (!Number.isInteger(lead) || lead < 0 || lead > 365) throw new AppError('invalid_input', 'Reminder lead time is a whole number of days from 0 to 365.', { field: 'reminderLeadDays' });
  next.reminderLeadDays = lead;
  if (input.reminderEnabled !== undefined) {
    if (typeof input.reminderEnabled !== 'boolean' || (input.reminderEnabled && labId !== 'main')) {
      throw new AppError('invalid_input', 'Automatic reminders are available only for your own lab.', { field: 'reminderEnabled' });
    }
    next.reminderEnabled = input.reminderEnabled;
  }
  for (const f of TEXT_FIELDS) {
    if (input[f] === undefined) continue;
    const v = input[f];
    if (v === null || v === '') { delete next[f]; continue; }
    if (typeof v !== 'string' || v.length > 200) throw new AppError('invalid_input', `${f} is not valid.`, { field: f });
    next[f] = v;
  }
  if (payload.timeZone !== undefined && !isValidTimeZone(payload.timeZone)) throw new AppError('invalid_input', 'That is not a time zone name such as America/New_York.', { field: 'timeZone' });

  // A choice the person cannot actually use is refused here, not when the first deviation fails.
  const changed = (f: keyof LabSettings) => next[f] !== current[f];
  const refuse = (field: string, message: string) => { throw new AppError('invalid_input', message, { field }); };
  const check = async (status: number, field: string, message: string) => {
    if (status === 200) return;
    if (status === 429 || status >= 500) throw new AppError('atlassian_error', 'Atlassian is busy. Try again in a moment.', { retryable: true });
    refuse(field, message);
  };
  if (next.jiraProjectId && changed('jiraProjectId')) {
    const r = await asUser(client, 'jira', path`/rest/api/3/project/${next.jiraProjectId}`);
    await check(r.status, 'jiraProjectId', 'You cannot use that Jira project. It does not exist or you may not create issues in it.');
    const j = r.json as { key?: string; projectTypeKey?: string } | null;
    if (j?.projectTypeKey === 'service_desk') refuse('jiraProjectId', 'That is a service project. Deviation issues go into a software or business project.');
    if (j?.key) next.jiraProjectKey = j.key;
    if (!input.issueTypeId) delete next.issueTypeId; // the old issue type belongs to the old project
  }
  if (next.serviceDeskId && changed('serviceDeskId')) {
    const r = await asUser<{ projectKey?: string }>(client, 'jira', path`/rest/servicedeskapi/servicedesk/${next.serviceDeskId}`);
    await check(r.status, 'serviceDeskId', 'You cannot use that service desk.');
    if (r.json?.projectKey) next.serviceDeskProjectKey = r.json.projectKey;
    if (!input.requestTypeId) delete next.requestTypeId;
  }
  if (next.serviceDeskId && next.requestTypeId && (changed('requestTypeId') || changed('serviceDeskId'))) {
    const r = await asUser<{ requestTypeFields?: { fieldId: string; required: boolean }[] }>(client, 'jira', path`/rest/servicedeskapi/servicedesk/${next.serviceDeskId}/requesttype/${next.requestTypeId}/field`);
    await check(r.status, 'requestTypeId', 'That request type is not available on this service desk.');
    const extra = unusableFields(r.json?.requestTypeFields ?? []);
    if (extra.length) refuse('requestTypeId', `That request type requires ${extra.join(', ')}, which a deviation cannot fill. Pick one that needs only a summary and a description.`);
  }
  if (next.confluenceSpaceId && changed('confluenceSpaceId')) {
    let status = 0;
    let key: string | undefined;
    try {
      const r = await asUser<{ key?: string }>(client, 'confluence', path`/wiki/api/v2/spaces/${next.confluenceSpaceId}`);
      status = r.status; key = r.json?.key;
    } catch { status = 404; }
    await check(status, 'confluenceSpaceId', 'You cannot use that Confluence space, or Confluence is not connected to this site.');
    if (key) next.confluenceSpaceKey = key;
  }

  // Scheduled writes run as the app. Only a Jira admin may opt in or redirect them.
  if (labId === 'main' && (current.reminderEnabled || next.reminderEnabled)) {
    const auth = await asUser<{permissions?: {ADMINISTER?: {havePermission?: boolean}}}>(client, 'jira', '/rest/api/3/mypermissions?permissions=ADMINISTER');
    if (auth.status !== 200 || auth.json?.permissions?.ADMINISTER?.havePermission !== true) {
      throw new AppError('forbidden', 'Only a Jira administrator can change settings with automatic reminders enabled.');
    }
    if (next.reminderEnabled && !(next.serviceDeskId && next.requestTypeId) && !(next.jiraProjectId && next.issueTypeId)) {
      refuse('reminderEnabled', 'Choose a service desk and request type, or a Jira project and issue type, for reminders.');
    }
  }
  const saved = await patchSettingsChecked(store, labId, lab.rowVersion, payload.expectedVersion, next);
  let result = saved;
  const tz = payload.timeZone as string | undefined;
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 80) : undefined;
  if ((tz && tz !== saved.timeZone) || (name && name !== saved.name)) {
    await store.upsertLab({ ...saved, timeZone: tz ?? saved.timeZone, name: name ?? saved.name, rowVersion: saved.rowVersion });
    result = (await store.getLab(labId)) ?? saved;
  }
  if (labId === 'main') await syncIntegrationSettings(store);
  clearSiteChecks();
  return { settings: publicSettings(result.settings as StoredSettings), lab: { id: result.id, name: result.name, timeZone: result.timeZone, rowVersion: result.rowVersion } };
}

async function patchSettingsChecked(store: Store, labId: LabId, loadedVersion: number, expected: number, next: LabSettings): Promise<Lab> {
  if (loadedVersion !== expected) {
    const cur = await store.getLab(labId);
    throw new AppError('stale', 'Somebody changed the settings. Review the current values and save again.', { details: { current: cur ? publicSettings(cur.settings as StoredSettings) : null, currentVersion: cur?.rowVersion } });
  }
  // Never reapply an outdated form over a concurrent change to the reminder destination.
  const before = await store.getLab(labId);
  const settings: StoredSettings = { ...next, setup: (before?.settings as StoredSettings | undefined)?.setup };
  const saved = await store.updateLabSettings(labId, settings, expected);
  if (!saved) throw new AppError('stale', 'Somebody changed the settings. Reload them before saving.');
  return saved;
}
