// Confluence side of a deviation: the impact report page (v2 API), its Asfound page property, read-back, and the new
// version written at closure. A Jira-only install answers 4xx (or the call throws): that is "Confluence not connected".
import { RECORD_PROPERTY_KEY } from '../../domain/forge-keys';
import type { AtlassianClient, AtlassianResponse, Actor } from './client';
import { path } from './client';
import { errorText, retryLater, transient, type StepResult } from './jira';

export const PAGE_PROPERTY_KEY = RECORD_PROPERTY_KEY;

export interface PageProperty { v: 1; labId: string; kind: 'impact_report' | 'audit_pack'; deviationId?: string; instrumentId?: string; opKey: string }

const notConnected = (detail: string): StepResult => ({
  ok: false, retry: false, code: 'confluence_not_connected',
  message: `Confluence is not connected to Asfound on this site (${detail}). Install Asfound in Confluence too (Settings shows the two steps), then retry. The impact view in the app can be printed meanwhile.`,
});

async function call<T>(client: AtlassianClient, req: Parameters<AtlassianClient['request']>[0]): Promise<AtlassianResponse<T> | StepResult> {
  try {
    return await client.request<T>(req);
  } catch (e) {
    return notConnected(e instanceof Error ? e.message.slice(0, 120) : 'no answer');
  }
}
const isStep = (x: unknown): x is StepResult => !!x && typeof x === 'object' && 'ok' in (x as object) && 'retry' in (x as object);

export async function findOwnSpace(client: AtlassianClient, as: Actor, preferKey?: string): Promise<{ id: string; key: string } | StepResult | null> {
  const r = await call<{ results?: { id: string; key: string; name: string }[] }>(client, { product: 'confluence', as, method: 'GET', path: `/wiki/api/v2/spaces?keys=${encodeURIComponent(preferKey ?? 'ASF')}&limit=25` });
  if (isStep(r)) return r;
  if (transient(r)) return retryLater(r, 'Confluence');
  if (r.status === 401) return notConnected(`HTTP ${r.status}`);
  if (r.status !== 200) return null;
  const v = r.json?.results ?? [];
  const hit = v.find((s) => s.key === (preferKey ?? 'ASF')) ?? v.find((s) => /lab quality/i.test(s.name)) ?? v.find((s) => /asfound/i.test(s.name));
  return hit ? { id: String(hit.id), key: hit.key } : null;
}

/** An existing page with this exact title in the space, and its opKey when it carries our property. */
async function pageByTitle(client: AtlassianClient, as: Actor, spaceId: string, title: string): Promise<{ id: string; opKey: string | null; url: string } | null> {
  const r = await call<{ results?: { id: string; _links?: { webui?: string } }[]; _links?: { base?: string } }>(client, {
    product: 'confluence', as, method: 'GET', path: `/wiki/api/v2/pages?space-id=${encodeURIComponent(spaceId)}&title=${encodeURIComponent(title)}&status=current&limit=5`,
  });
  if (isStep(r) || r.status !== 200) return null;
  const hit = r.json?.results?.[0];
  if (!hit) return null;
  const p = await call<{ results?: { key: string; value?: PageProperty }[] }>(client, { product: 'confluence', as, method: 'GET', path: path`/wiki/api/v2/pages/${hit.id}/properties` + `?key=${PAGE_PROPERTY_KEY}` });
  const opKey = !isStep(p) && p.status === 200 ? p.json?.results?.find((x) => x.key === PAGE_PROPERTY_KEY)?.value?.opKey ?? null : null;
  const base = r.json?._links?.base ?? '';
  return { id: String(hit.id), opKey, url: hit._links?.webui ? `${base}${hit._links.webui}` : '' };
}

export interface CreatePage { spaceId: string; title: string; storage: string; property: PageProperty; labels?: string[] }

/** Looks the page up by title and property, creates it when missing (a taken title gets the deviation id), sets the property, reads it back. */
export async function upsertReportPage(client: AtlassianClient, as: Actor, c: CreatePage, uniqueSuffix: string): Promise<StepResult> {
  let title = c.title;
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await pageByTitle(client, as, c.spaceId, title);
    if (existing && existing.opKey === c.property.opKey) {
      const back = await readBackPage(client, as, existing.id);
      return back.ok ? { ...back, reused: true } : back;
    }
    if (existing) { title = `${c.title} (${uniqueSuffix})`; continue; }
    const r = await call<{ id: string; _links?: { webui?: string; base?: string } }>(client, {
      product: 'confluence', as, method: 'POST', path: '/wiki/api/v2/pages',
      body: { spaceId: c.spaceId, status: 'current', title, body: { representation: 'storage', value: c.storage } },
    });
    if (isStep(r)) return r;
    if (transient(r)) return retryLater(r, 'Confluence');
    if (r.status === 400 && /title/i.test(errorText(r)) && attempt === 0) { title = `${c.title} (${uniqueSuffix})`; continue; }
    if (r.status === 401) return notConnected(`HTTP 401`);
    if (r.status === 403 || r.status === 404) {
      return { ok: false, retry: false, code: 'no_space_access', message: `Confluence refused the report page in the chosen space (${errorText(r)}). Choose a space you can write to in Settings, then retry.` };
    }
    if (r.status >= 300 || !r.json?.id) return { ok: false, retry: false, code: 'confluence_rejected', message: `Confluence did not create the report page: ${errorText(r)}` };
    const id = String(r.json.id);
    const prop = await call(client, { product: 'confluence', as, method: 'POST', path: path`/wiki/api/v2/pages/${id}/properties`, body: { key: PAGE_PROPERTY_KEY, value: c.property } });
    if (!isStep(prop) && transient(prop)) return retryLater(prop, 'Confluence');
    if (c.labels?.length) {
      await call(client, { product: 'confluence', as, method: 'POST', path: path`/wiki/rest/api/content/${id}/label`, body: c.labels.map((name) => ({ prefix: 'global', name })) });
    }
    const back = await readBackPage(client, as, id);
    if (!back.ok) return back;
    const base = r.json._links?.base ?? '';
    return { ...back, url: back.url || (r.json._links?.webui ? `${base}${r.json._links.webui}` : '') };
  }
  return { ok: false, retry: false, code: 'confluence_rejected', message: 'A page with the report title already exists in the space and belongs to something else.' };
}

export async function readBackPage(client: AtlassianClient, as: Actor, id: string): Promise<StepResult & { version?: number; title?: string }> {
  const r = await call<{ id: string; title: string; version?: { number: number }; _links?: { webui?: string; base?: string } }>(client, { product: 'confluence', as, method: 'GET', path: path`/wiki/api/v2/pages/${id}` + '?body-format=storage' });
  if (isStep(r)) return r;
  if (transient(r)) return retryLater(r, 'Confluence');
  if (r.status !== 200 || !r.json?.id) return { ok: false, retry: false, code: 'not_read_back', message: `The report page ${id} was created but could not be read back (${r.status}).` };
  const base = r.json._links?.base ?? '';
  return { ok: true, key: String(r.json.id), id: String(r.json.id), url: r.json._links?.webui ? `${base}${r.json._links.webui}` : '', version: r.json.version?.number, title: r.json.title };
}

/** New version of an existing page (closure). */
export async function updatePage(client: AtlassianClient, as: Actor, id: string, title: string | null, storage: string, message: string): Promise<StepResult> {
  const cur = await readBackPage(client, as, id);
  if (!cur.ok) return cur;
  const r = await call(client, {
    product: 'confluence', as, method: 'PUT', path: path`/wiki/api/v2/pages/${id}`,
    body: { id, status: 'current', title: title ?? cur.title, body: { representation: 'storage', value: storage }, version: { number: (cur.version ?? 1) + 1, message } },
  });
  if (isStep(r)) return r;
  if (transient(r)) return retryLater(r, 'Confluence');
  if (r.status >= 300) return { ok: false, retry: false, code: 'confluence_rejected', message: `Confluence did not accept the new version of the report: ${errorText(r)}` };
  return { ok: true, key: id, id, url: cur.url };
}
