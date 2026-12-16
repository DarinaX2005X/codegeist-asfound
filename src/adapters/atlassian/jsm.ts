// JSM side of a deviation: the repair / recalibration request on the lab's service desk (servicedeskapi through requestJira;
// probe 2: request types "Request hardware repair" / "Report broken hardware" exist on an ITSM desk).
import type { AtlassianClient, Actor } from './client';
import { path } from './client';
import { errorText, retryLater, transient, type StepResult } from './jira';

export interface DeskChoice { serviceDeskId: string; requestTypeId: string; projectKey?: string }

/** Settings first; otherwise Asfound's own desk (key ASFSD or "… Lab Equipment Service"), never another team's desk. */
export async function findOwnServiceDesk(client: AtlassianClient, as: Actor): Promise<{ id: string; projectKey: string } | null> {
  const r = await client.request<{ values?: { id: string; projectKey: string; projectName: string }[] }>({ product: 'jira', as, method: 'GET', path: '/rest/servicedeskapi/servicedesk?limit=100' });
  if (r.status !== 200) return null;
  const v = r.json?.values ?? [];
  const hit = v.find((d) => d.projectKey === 'ASFSD') ?? v.find((d) => /lab equipment service/i.test(d.projectName));
  return hit ? { id: String(hit.id), projectKey: hit.projectKey } : null;
}

export async function pickRequestType(client: AtlassianClient, as: Actor, serviceDeskId: string): Promise<{ id: string; name: string } | null> {
  const r = await client.request<{ values?: { id: string; name: string }[] }>({ product: 'jira', as, method: 'GET', path: path`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype` + '?limit=100' });
  if (r.status !== 200) return null;
  const v = r.json?.values ?? [];
  return v.find((t) => /request hardware repair/i.test(t.name)) ?? v.find((t) => /broken hardware/i.test(t.name)) ?? v.find((t) => /repair|hardware|equipment/i.test(t.name)) ?? null;
}

/** Required fields beyond summary/description cannot be filled by Asfound: name them. */
export async function extraRequiredFields(client: AtlassianClient, as: Actor, serviceDeskId: string, requestTypeId: string): Promise<string[] | StepResult> {
  const r = await client.request<{ requestTypeFields?: { fieldId: string; name?: string; required: boolean }[] }>({
    product: 'jira', as, method: 'GET', path: path`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype/${requestTypeId}/field`,
  });
  if (transient(r)) return retryLater(r, 'Jira Service Management');
  if (r.status !== 200) return [];
  return (r.json?.requestTypeFields ?? []).filter((f) => f.required && f.fieldId !== 'summary' && f.fieldId !== 'description').map((f) => f.name ?? f.fieldId);
}

export async function createRequest(client: AtlassianClient, as: Actor, d: DeskChoice, summary: string, description: string): Promise<StepResult> {
  const r = await client.request<{ issueKey: string; issueId: string; _links?: { web?: string } }>({
    product: 'jira', as, method: 'POST', path: '/rest/servicedeskapi/request',
    body: { serviceDeskId: d.serviceDeskId, requestTypeId: d.requestTypeId, requestFieldValues: { summary: summary.slice(0, 250), description } },
  });
  if (transient(r)) return retryLater(r, 'Jira Service Management');
  if (r.status === 400) {
    const j = (r.json ?? {}) as { errors?: { field?: string; errorMessage?: string }[] };
    const fields = (j.errors ?? []).map((e) => e.field).filter(Boolean);
    return { ok: false, retry: false, code: 'request_type_fields', message: `The request type needs fields Asfound cannot fill${fields.length ? ` (${fields.join(', ')})` : ''}: ${errorText(r)} Choose another request type in Settings, then retry.` };
  }
  if (r.status === 401 || r.status === 403) return { ok: false, retry: false, code: 'no_service_desk', message: `You cannot raise requests on this service desk (${errorText(r)}). Ask its admin to add you, or choose another desk in Settings, then retry.` };
  if (r.status === 404) return { ok: false, retry: false, code: 'no_service_desk', message: 'The service desk or request type no longer exists. Choose one in Settings, then retry.' };
  if (r.status >= 300 || !r.json?.issueKey) return { ok: false, retry: false, code: 'jsm_rejected', message: `The service request was not created: ${errorText(r)}` };
  return { ok: true, key: r.json.issueKey, id: String(r.json.issueId), url: r.json._links?.web ?? '' };
}

export async function readBackRequest(client: AtlassianClient, as: Actor, key: string): Promise<StepResult> {
  const r = await client.request<{ issueKey?: string; issueId?: string; _links?: { web?: string } }>({ product: 'jira', as, method: 'GET', path: path`/rest/servicedeskapi/request/${key}` });
  if (transient(r)) return retryLater(r, 'Jira Service Management');
  if (r.status !== 200) return { ok: false, retry: false, code: 'not_read_back', message: `${key} was created but could not be read back (${r.status}).` };
  return { ok: true, key, id: String(r.json?.issueId ?? ''), url: r.json?._links?.web ?? '' };
}
