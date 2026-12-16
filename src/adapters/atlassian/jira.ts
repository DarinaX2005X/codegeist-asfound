// Jira side of a deviation: owner issues with the indexed issue property (set in the create call, so a crash after
// create still leaves the property the lookup finds), JQL lookup by the indexed property, read-back, transitions, comments.
// Everything goes through AtlassianClient so the judge path can use the recording fake.
import { RECORD_PROPERTY_KEY } from '../../domain/forge-keys';
import type { AtlassianClient, AtlassianResponse, Actor } from './client';
import { path } from './client';
import type { AsfoundIssueProperty } from '../../domain/types';

export const PROPERTY_KEY = RECORD_PROPERTY_KEY;

/** What one external step produced: the object, a retryable hiccup, or a failure the person must act on. */
export type StepResult =
  | { ok: true; key: string; id: string; url: string; reused?: boolean }
  | { ok: false; retry: true; message: string; retryAfterSeconds?: number }
  | { ok: false; retry: false; code: string; message: string };

export const transient = (r: AtlassianResponse) => r.status === 429 || r.status >= 500;
export const retryLater = (r: AtlassianResponse, what: string): StepResult => ({
  ok: false, retry: true, retryAfterSeconds: r.retryAfterSeconds,
  message: r.status === 429 ? `${what} is busy (rate limit); Asfound will try again.` : `${what} did not answer (${r.status}); Asfound will try again.`,
});

/** Atlassian error bodies → one readable line. */
export function errorText(r: AtlassianResponse): string {
  const j = (r.json ?? {}) as { errorMessages?: string[]; errors?: Record<string, string>; message?: string; errorMessage?: string };
  const parts = [...(j.errorMessages ?? []), ...Object.entries(j.errors ?? {}).map(([k, v]) => `${k}: ${v}`)];
  if (j.message) parts.push(j.message);
  if (j.errorMessage) parts.push(j.errorMessage);
  return parts.join(' ').slice(0, 400) || (r.text ?? '').slice(0, 200) || `HTTP ${r.status}`;
}

export const siteBase = (self: unknown): string | null => (typeof self === 'string' && self.includes('/rest/') ? self.split('/rest/')[0] : null);

// ---- Atlassian Document Format, the small subset the issue description uses.
export type Adf = Record<string, unknown>;
export const adfText = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]): Adf => ({ type: 'text', text, ...(marks ? { marks } : {}) });
export const adfPara = (...content: Adf[]): Adf => ({ type: 'paragraph', content: content.filter((c) => (c.text as string) !== '') });
export const adfBullets = (items: Adf[][]): Adf => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [adfPara(...c)] })) });
export const adfHeading = (text: string, level = 3): Adf => ({ type: 'heading', attrs: { level }, content: [adfText(text)] });
export const adfDoc = (...content: Adf[]): Adf => ({ type: 'doc', version: 1, content });
export const strong = (text: string) => adfText(text, [{ type: 'strong' }]);
export const link = (text: string, href: string) => adfText(text, [{ type: 'link', attrs: { href } }]);

export interface IssueRef { key: string; id: string; url: string }

/** Finds the issue carrying our property with this opKey. The index lags about 1.5 s after create, so it may retry. */
export async function findIssueByOpKey(client: AtlassianClient, as: Actor, opKey: string, opts: { tries?: number; wait?: (ms: number) => Promise<void> } = {}): Promise<IssueRef | null | StepResult> {
  const tries = opts.tries ?? 1;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await (opts.wait ?? ((m) => new Promise((r) => setTimeout(r, m))))(1200);
    const r = await client.request<{ issues?: { key: string; id: string; self?: string }[] }>({
      product: 'jira', as, method: 'POST', path: '/rest/api/3/search/jql',
      body: { jql: `btOpKey = "${opKey.replace(/"/g, '\\"')}"`, fields: ['summary'], maxResults: 2 },
    });
    if (transient(r)) return retryLater(r, 'Jira search');
    if (r.status >= 400) return null; // search unavailable: fall back to create (our own artifact row still guards repeats)
    const hit = r.json?.issues?.[0];
    if (hit) {
      const base = siteBase(hit.self);
      return { key: hit.key, id: hit.id, url: base ? `${base}/browse/${hit.key}` : '' };
    }
  }
  return null;
}

export interface CreateIssue {
  projectId?: string;
  projectKey?: string;
  issueTypeId: string;
  summary: string;
  description: Adf;
  labels: string[];
  assigneeAccountId?: string | null;
  property: AsfoundIssueProperty;
}

export async function createIssue(client: AtlassianClient, as: Actor, c: CreateIssue): Promise<StepResult> {
  const fields: Record<string, unknown> = {
    project: c.projectId ? { id: c.projectId } : { key: c.projectKey },
    issuetype: { id: c.issueTypeId },
    summary: c.summary.slice(0, 250),
    description: c.description,
    labels: c.labels,
  };
  if (c.assigneeAccountId) fields.assignee = { accountId: c.assigneeAccountId };
  const send = (f: Record<string, unknown>) => client.request<{ key: string; id: string; self?: string }>({
    product: 'jira', as, method: 'POST', path: '/rest/api/3/issue',
    body: { fields: f, properties: [{ key: PROPERTY_KEY, value: c.property }] },
  });
  let r = await send(fields);
  // The person may not be assignable in this project: create unassigned rather than fail.
  if (r.status === 400 && fields.assignee && /assignee/i.test(errorText(r))) {
    delete fields.assignee;
    r = await send(fields);
  }
  if (transient(r)) return retryLater(r, 'Jira');
  if (r.status === 401 || r.status === 403 || r.status === 404 || (r.status === 400 && /project/i.test(errorText(r)))) {
    return { ok: false, retry: false, code: 'no_project_access', message: `Jira refused to create the issue in ${c.projectKey ?? 'the chosen project'}: ${errorText(r)} Check the project in Asfound Settings, then retry.` };
  }
  if (r.status >= 300 || !r.json?.key) return { ok: false, retry: false, code: 'jira_rejected', message: `Jira did not create the issue: ${errorText(r)}` };
  const base = siteBase(r.json.self);
  return { ok: true, key: r.json.key, id: r.json.id, url: base ? `${base}/browse/${r.json.key}` : '' };
}

/** Reads the issue back and makes sure our property is on it (sets it when the read shows it missing). */
export async function readBackIssue(client: AtlassianClient, as: Actor, key: string, property: AsfoundIssueProperty): Promise<StepResult> {
  const r = await client.request<{ key: string; id: string; self?: string; properties?: Record<string, { opKey?: string }> }>({
    product: 'jira', as, method: 'GET', path: path`/rest/api/3/issue/${key}` + `?fields=summary,status&properties=${PROPERTY_KEY}`,
  });
  if (transient(r)) return retryLater(r, 'Jira');
  if (r.status !== 200 || !r.json?.key) return { ok: false, retry: false, code: 'not_read_back', message: `${key} was created but could not be read back (${r.status}).` };
  if (r.json.properties && r.json.properties[PROPERTY_KEY]?.opKey !== property.opKey) {
    const s = await setIssueProperty(client, as, key, property);
    if (!s.ok) return s;
  }
  const base = siteBase(r.json.self);
  return { ok: true, key: r.json.key, id: r.json.id, url: base ? `${base}/browse/${r.json.key}` : '' };
}

export async function setIssueProperty(client: AtlassianClient, as: Actor, key: string, property: AsfoundIssueProperty): Promise<StepResult> {
  const r = await client.request({ product: 'jira', as, method: 'PUT', path: path`/rest/api/3/issue/${key}/properties/${PROPERTY_KEY}`, body: property });
  if (transient(r)) return retryLater(r, 'Jira');
  if (r.status >= 300) return { ok: false, retry: false, code: 'property_not_set', message: `Asfound could not mark ${key} (${errorText(r)}).` };
  return { ok: true, key, id: '', url: '' };
}

export async function readIssueProperty(client: AtlassianClient, as: Actor, key: string): Promise<AsfoundIssueProperty | null> {
  const r = await client.request<{ value?: AsfoundIssueProperty }>({ product: 'jira', as, method: 'GET', path: path`/rest/api/3/issue/${key}/properties/${PROPERTY_KEY}` });
  return r.status === 200 && r.json?.value && r.json.value.v === 1 ? r.json.value : null;
}

/** Moves an issue to a done-category status when its workflow offers one. False when it does not (nothing is forced). */
export async function transitionToDone(client: AtlassianClient, as: Actor, key: string): Promise<boolean> {
  const r = await client.request<{ transitions?: { id: string; to?: { statusCategory?: { key?: string } } }[] }>({ product: 'jira', as, method: 'GET', path: path`/rest/api/3/issue/${key}/transitions` });
  const t = r.status === 200 ? r.json?.transitions?.find((x) => x.to?.statusCategory?.key === 'done') : undefined;
  if (!t) return false;
  const p = await client.request({ product: 'jira', as, method: 'POST', path: path`/rest/api/3/issue/${key}/transitions`, body: { transition: { id: t.id } } });
  return p.status < 300;
}

export async function addComment(client: AtlassianClient, as: Actor, key: string, body: Adf): Promise<boolean> {
  const r = await client.request({ product: 'jira', as, method: 'POST', path: path`/rest/api/3/issue/${key}/comment`, body: { body } });
  return r.status < 300;
}

export async function addLabels(client: AtlassianClient, as: Actor, key: string, labels: string[]): Promise<boolean> {
  const r = await client.request({ product: 'jira', as, method: 'PUT', path: path`/rest/api/3/issue/${key}`, body: { update: { labels: labels.map((l) => ({ add: l })) } } });
  return r.status < 300;
}

// ---- Choosing where to create (Settings first; otherwise Asfound's own project, never another team's).

export async function findOwnProject(client: AtlassianClient, as: Actor): Promise<{ id: string; key: string } | null> {
  const r = await client.request<{ values?: { id: string; key: string; name: string }[] }>({ product: 'jira', as, method: 'GET', path: '/rest/api/3/project/search?query=Asfound&maxResults=50' });
  if (r.status !== 200) return null;
  const v = r.json?.values ?? [];
  const hit = v.find((p) => p.key === 'ASF') ?? v.find((p) => /lab quality/i.test(p.name)) ?? v.find((p) => /asfound/i.test(p.name));
  return hit ? { id: hit.id, key: hit.key } : null;
}

export async function pickIssueType(client: AtlassianClient, as: Actor, projectIdOrKey: string): Promise<string | null> {
  const r = await client.request<{ issueTypes?: { id: string; name: string; subtask?: boolean }[]; values?: { id: string; name: string; subtask?: boolean }[] }>({
    product: 'jira', as, method: 'GET', path: path`/rest/api/3/issue/createmeta/${projectIdOrKey}/issuetypes`,
  });
  if (r.status !== 200) return null;
  const types = (r.json?.issueTypes ?? r.json?.values ?? []).filter((t) => !t.subtask);
  return (types.find((t) => /^task$/i.test(t.name)) ?? types[0])?.id ?? null;
}

/** Display names for account ids (decided by, opened by). Missing ones stay out of the map. */
export async function accountNames(client: AtlassianClient, as: Actor, ids: string[]): Promise<Record<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  try {
    const r = await client.request<{ values?: { accountId: string; displayName: string }[] }>({
      product: 'jira', as, method: 'GET', path: `/rest/api/3/user/bulk?${uniq.slice(0, 50).map((a) => `accountId=${encodeURIComponent(a)}`).join('&')}`,
    });
    if (r.status !== 200) return {};
    return Object.fromEntries((r.json?.values ?? []).map((u) => [u.accountId, u.displayName]));
  } catch {
    return {};
  }
}
