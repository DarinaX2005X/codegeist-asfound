// "Is the site wired up?": live checks shown on the first page and in Settings. Cached for a minute per person.
import type { LabSettings } from '../../domain/types';
import { getAtlassian, path, type AtlassianClient } from '../../adapters/atlassian/client';

export interface SiteChecks {
  confluenceConnected: boolean;
  serviceDeskOk: boolean;
  /** The server cannot see whether Rovo is on for the site: the UI asks `rovo.isEnabled()` from @forge/bridge. */
  rovoEnabled: boolean | null;
  details: { confluence: string; serviceDesk: string };
}

const cache = new Map<string, { at: number; value: SiteChecks }>();
export function clearSiteChecks() { cache.clear(); }

export async function siteChecks(settings: LabSettings, accountId: string | null, client: AtlassianClient = getAtlassian(), now = Date.now()): Promise<SiteChecks> {
  const key = `${accountId ?? ''}:${settings.serviceDeskId ?? ''}:${settings.requestTypeId ?? ''}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < 60_000) return hit.value;

  const confluence = (async () => {
    try {
      const r = await client.request({ product: 'confluence', as: 'user', method: 'GET', path: '/wiki/api/v2/spaces?limit=1' });
      if (r.status === 200) return { ok: true, why: 'Confluence answered.' };
      return { ok: false, why: 'Confluence is not connected to this site yet: install Asfound in Confluence too.' };
    } catch {
      return { ok: false, why: 'Confluence is not connected to this site yet: install Asfound in Confluence too.' };
    }
  })();
  const desk = (async () => {
    if (!settings.serviceDeskId || !settings.requestTypeId) return { ok: false, why: 'No service desk and request type are chosen yet.' };
    try {
      const r = await client.request({ product: 'jira', as: 'user', method: 'GET', path: path`/rest/servicedeskapi/servicedesk/${settings.serviceDeskId}/requesttype/${settings.requestTypeId}/field` });
      if (r.status === 200) return { ok: true, why: 'The service desk and request type answer.' };
      return { ok: false, why: 'The chosen service desk or request type is not available to you any more. Pick another in Settings.' };
    } catch {
      return { ok: false, why: 'Service desk could not be reached.' };
    }
  })();
  const [c, d] = await Promise.all([confluence, desk]);
  const value: SiteChecks = { confluenceConnected: c.ok, serviceDeskOk: d.ok, rovoEnabled: null, details: { confluence: c.why, serviceDesk: d.why } };
  cache.set(key, { at: now, value });
  return value;
}
