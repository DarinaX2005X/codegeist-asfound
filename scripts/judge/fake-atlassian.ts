// Recording fake of Jira, JSM and Confluence REST for the judge path. Answers the calls the deviation fan-out makes
// with the shapes the real APIs returned on the demo site (PLAN probes 1, 2, 7). Keeps state so lookups after a create
// find the object, which is what proves "a second advance creates nothing".
import { RECORD_PROPERTY_KEY } from '../../src/domain/forge-keys';
import { recordingClient, type AtlassianRequest, type AtlassianResponse, type RecordedCall } from '../../src/adapters/atlassian/client';

interface FakeIssue { key: string; id: string; fields: Record<string, unknown>; properties: Record<string, unknown> }
interface FakePage { id: string; title: string; spaceId: string; version: number; body: string; properties: Record<string, unknown> }

export function fakeAtlassian() {
  const issues: FakeIssue[] = [];
  const pages: FakePage[] = [];
  let issueSeq = 0;
  let pageSeq = 1000;
  const json = (status: number, body: unknown): AtlassianResponse => ({ status, json: body });
  const is = (method: string, re: RegExp) => (req: AtlassianRequest) => req.method === method && re.test(req.path);
  const body = (req: AtlassianRequest) => (req.body ?? {}) as Record<string, any>;

  const handlers = [
    { match: is('GET', /^\/rest\/api\/3\/myself/), respond: () => json(200, { accountId: 'judge-account', displayName: 'Judge' }) },
    { match: is('GET', /^\/rest\/api\/3\/project\/search/), respond: () => json(200, { values: [{ id: '10300', key: 'LABQ', name: 'Lab Quality', projectTypeKey: 'software' }] }) },
    { match: is('GET', /^\/rest\/api\/3\/project\/[A-Z]+$/), respond: (req: AtlassianRequest) => (/LABQ|LABSD/.test(req.path) ? json(200, { id: req.path.endsWith('LABQ') ? '10300' : '10301', key: req.path.split('/').pop() }) : json(404, { errorMessages: ['No project'] })) },
    { match: is('POST', /^\/rest\/api\/3\/project$/), respond: (req: AtlassianRequest) => json(201, { id: String(10300 + issues.length), key: body(req).key }) },
    { match: is('GET', /^\/rest\/api\/3\/issue\/createmeta\//), respond: () => json(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }] }) },
    {
      match: is('POST', /^\/rest\/api\/3\/issue$/),
      respond: (req: AtlassianRequest) => {
        const b = body(req);
        const key = `LABQ-${++issueSeq}`;
        const props = Object.fromEntries(((b.properties ?? []) as { key: string; value: unknown }[]).map((p) => [p.key, p.value]));
        issues.push({ key, id: String(20000 + issueSeq), fields: b.fields ?? {}, properties: props });
        return json(201, { key, id: String(20000 + issueSeq), self: `https://judge.atlassian.net/rest/api/3/issue/${key}` });
      },
    },
    {
      match: is('PUT', /^\/rest\/api\/3\/issue\/[^/]+\/properties\/[^/]+$/),
      respond: (req: AtlassianRequest) => {
        const [, , , , , key, , prop] = req.path.split('/');
        const i = issues.find((x) => x.key === decodeURIComponent(key));
        if (!i) return json(404, { errorMessages: ['Issue does not exist'] });
        i.properties[decodeURIComponent(prop)] = req.body;
        return json(200, {});
      },
    },
    {
      match: is('GET', /^\/rest\/api\/3\/issue\/[^/?]+/),
      respond: (req: AtlassianRequest) => {
        const key = decodeURIComponent(req.path.split('/')[5].split('?')[0]);
        const i = issues.find((x) => x.key === key);
        return i ? json(200, { key: i.key, id: i.id, fields: i.fields }) : json(404, { errorMessages: ['Issue does not exist'] });
      },
    },
    {
      match: is('POST', /^\/rest\/api\/3\/search\/jql/),
      respond: (req: AtlassianRequest) => {
        const jql = String(body(req).jql ?? '');
        const op = /btOpKey\s*=\s*"([^"]+)"/.exec(jql)?.[1] ?? /opKey\s*=\s*"([^"]+)"/.exec(jql)?.[1];
        const found = op ? issues.filter((i) => (i.properties[RECORD_PROPERTY_KEY] as { opKey?: string } | undefined)?.opKey === op) : [];
        return json(200, { issues: found.map((i) => ({ key: i.key, id: i.id, fields: i.fields })) });
      },
    },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\?/), respond: () => json(200, { values: [{ id: '50', projectKey: 'LABSD', projectName: 'Lab Equipment Service' }] }) },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\/[^/]+\/requesttype\?/), respond: () => json(200, { values: [{ id: '401', name: 'Request hardware repair' }, { id: '402', name: 'Report broken hardware' }] }) },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\/[^/]+\/requesttype\/[^/]+\/field/), respond: () => json(200, { requestTypeFields: [{ fieldId: 'summary', required: true }, { fieldId: 'description', required: false }] }) },
    {
      match: is('POST', /^\/rest\/servicedeskapi\/request$/),
      respond: (req: AtlassianRequest) => {
        const key = `LABSD-${++issueSeq}`;
        issues.push({ key, id: String(20000 + issueSeq), fields: (body(req).requestFieldValues ?? {}) as Record<string, unknown>, properties: {} });
        return json(201, { issueKey: key, issueId: String(20000 + issueSeq), _links: { web: `https://judge.atlassian.net/servicedesk/customer/portal/1/${key}` } });
      },
    },
    { match: is('GET', /^\/rest\/servicedeskapi\/request\/[^/]+$/), respond: (req: AtlassianRequest) => json(200, { issueKey: req.path.split('/').pop(), currentStatus: { status: 'Waiting for support' } }) },
    { match: is('GET', /^\/wiki\/api\/v2\/spaces/), respond: () => json(200, { results: [{ id: '7000', key: 'LABQ', name: 'Lab Quality', type: 'global' }] }) },
    { match: is('POST', /^\/wiki\/api\/v2\/spaces$/), respond: (req: AtlassianRequest) => json(201, { id: '7000', key: body(req).key }) },
    {
      match: is('GET', /^\/wiki\/api\/v2\/pages\?/),
      respond: (req: AtlassianRequest) => {
        const params = new URLSearchParams(req.path.split('?')[1]);
        return json(200, { results:pages.filter(p => p.spaceId === params.get('space-id') && p.title === params.get('title'))
          .map(p => ({ id:p.id, title:p.title, _links:{webui:'/spaces/LABQ/pages/'+p.id} })), _links:{base:'https://judge.atlassian.net/wiki'} });
      },
    },
    {
      match: is('GET', /^\/wiki\/api\/v2\/pages\/[^/]+\/properties\?/),
      respond: (req: AtlassianRequest) => {
        const p = pages.find(x=>x.id === req.path.split('/')[5]);
        if (!p) return json(404,{});
        const key = new URLSearchParams(req.path.split('?')[1]).get('key');
        return json(200,{ results:Object.entries(p.properties).filter(([k])=>!key || k===key).map(([k,value])=>({key:k,value})) });
      },
    },
    {
      match: is('POST', /^\/wiki\/api\/v2\/pages$/),
      respond: (req: AtlassianRequest) => {
        const b = body(req);
        if (pages.some(p=>p.spaceId === b.spaceId && p.title === b.title)) return json(400,{message:'Duplicate title'});
        const p: FakePage = { id: String(++pageSeq), title: String(b.title), spaceId: String(b.spaceId), version: 1, body: String(b.body?.value ?? ''), properties: {} };
        pages.push(p);
        return json(200, { id: p.id, title: p.title, version: { number: 1 }, _links: { webui: `/spaces/LABQ/pages/${p.id}`, base: 'https://judge.atlassian.net/wiki' } });
      },
    },
    {
      match: is('POST', /^\/wiki\/api\/v2\/pages\/[^/]+\/properties$/),
      respond: (req: AtlassianRequest) => {
        const p = pages.find((x) => x.id === req.path.split('/')[5]);
        if (!p) return json(404, {});
        p.properties[String(body(req).key)] = body(req).value;
        return json(200, {});
      },
    },
    {
      match: is('GET', /^\/wiki\/api\/v2\/pages\/[^/?]+(\?|$)/),
      respond: (req: AtlassianRequest) => {
        const p = pages.find((x) => x.id === req.path.split('/')[5].split('?')[0]);
        return p ? json(200, { id: p.id, title: p.title, version: { number: p.version }, body: { storage: { value: p.body } }, _links:{ webui:'/spaces/LABQ/pages/'+p.id, base:'https://judge.atlassian.net/wiki' } }) : json(404, {});
      },
    },
    {
      match: is('PUT', /^\/wiki\/api\/v2\/pages\/[^/]+$/),
      respond: (req: AtlassianRequest) => {
        const p = pages.find((x) => x.id === req.path.split('/')[5]);
        if (!p) return json(404, {});
        p.version = Number(body(req).version?.number ?? p.version + 1);
        p.body = String(body(req).body?.value ?? p.body);
        return json(200, { id: p.id, version: { number: p.version } });
      },
    },
  ];

  const { client, calls } = recordingClient(handlers);
  const created = (c: RecordedCall[]) => ({
    issues: c.filter((x) => x.method === 'POST' && x.path === '/rest/api/3/issue' && x.response.status === 201).length,
    requests: c.filter((x) => x.method === 'POST' && x.path === '/rest/servicedeskapi/request' && x.response.status === 201).length,
    pages: c.filter((x) => x.method === 'POST' && x.path === '/wiki/api/v2/pages' && x.response.status < 300).length,
  });
  return { client, calls, issues, pages, created: () => created(calls) };
}
