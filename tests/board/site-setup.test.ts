// Site setup against a stateful fake of Jira, JSM and Confluence. Proves: creates ASF / ASFSD / ASF once, a second run reuses,
// a foreign project on the key is left alone, Confluence missing is skipped (not failed), a failed step resumes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../../src/store';
import { recordingClient, type AtlassianRequest, type AtlassianResponse } from '../../src/adapters/atlassian/client';
import { ensureMainLab } from '../../src/services/lab/labs';
import { getSetupState, runSetup, setSetupEnqueuer, startSetup } from '../../src/services/lab/site-setup';

interface Proj { id: string; key: string; name: string; projectTypeKey: string; props: Record<string, unknown> }

function fakeSite(opts: { projects?: Proj[]; confluence?: boolean; failDeskOnce?: boolean } = {}) {
  const projects: Proj[] = [...(opts.projects ?? [])];
  const spaces: { id: string; key: string; name: string }[] = [];
  let id = 10300;
  let failDesk = opts.failDeskOnce ?? false;
  const res = (status: number, json: unknown = {}): AtlassianResponse => ({ status, json });
  const is = (m: string, re: RegExp) => (r: AtlassianRequest) => r.method === m && re.test(r.path);
  const seg = (r: AtlassianRequest, n: number) => decodeURIComponent(r.path.split('?')[0].split('/')[n]);
  const { client, calls } = recordingClient([
    { match: is('GET', /^\/rest\/api\/3\/myself/), respond: () => res(200, { accountId: 'app-user' }) },
    { match: is('GET', /^\/rest\/api\/3\/project\/[^/]+\/properties\//), respond: (r) => { const p = projects.find((x) => x.key === seg(r, 5)); return p && p.props.asfound ? res(200, p.props.asfound) : res(404); } },
    { match: is('PUT', /^\/rest\/api\/3\/project\/[^/]+\/properties\//), respond: (r) => { const p = projects.find((x) => x.key === seg(r, 5)); if (!p) return res(404); p.props.asfound = r.body; return res(200); } },
    { match: is('GET', /^\/rest\/api\/3\/project\/[^/]+$/), respond: (r) => { const p = projects.find((x) => x.key === seg(r, 5)); return p ? res(200, p) : res(404, { errorMessages: ['No project could be found'] }); } },
    {
      match: is('POST', /^\/rest\/api\/3\/project$/),
      respond: (r) => {
        const b = r.body as Proj;
        if (b.projectTypeKey === 'service_desk' && failDesk) { failDesk = false; return res(503); }
        if (projects.some((p) => p.key === b.key)) return res(400, { errors: { projectKey: 'Project key is already used' } });
        const p: Proj = { id: String(++id), key: b.key, name: b.name, projectTypeKey: b.projectTypeKey, props: {} };
        projects.push(p);
        return res(201, { id: Number(p.id), key: p.key });
      },
    },
    { match: is('GET', /^\/rest\/api\/3\/issue\/createmeta\/[^/]+\/issuetypes/), respond: () => res(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }, { id: '10002', name: 'Sub-task', subtask: true }] }) },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\?/), respond: () => res(200, { isLastPage: true, values: projects.filter((p) => p.projectTypeKey === 'service_desk').map((p) => ({ id: String(Number(p.id) - 10000), projectKey: p.key, projectName: p.name })) }) },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\/[^/]+$/), respond: (r) => { const p = projects.find((x) => String(Number(x.id) - 10000) === seg(r, 4)); return p ? res(200, { projectKey: p.key, projectName: p.name }) : res(404); } },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\/[^/]+\/requesttype\?/), respond: () => res(200, { values: [{ id: '31', name: 'Get IT help' }, { id: '32', name: 'Request hardware repair' }, { id: '33', name: 'Report broken hardware' }] }) },
    { match: is('GET', /^\/rest\/servicedeskapi\/servicedesk\/[^/]+\/requesttype\/[^/]+\/field/), respond: () => res(200, { requestTypeFields: [{ fieldId: 'summary', required: true }, { fieldId: 'description', required: false }] }) },
    { match: is('GET', /^\/wiki\/api\/v2\/spaces\?keys=/), respond: (r) => (opts.confluence === false ? res(404) : res(200, { results: spaces.filter((s) => s.key === decodeURIComponent(r.path.split('keys=')[1])) })) },
    { match: is('POST', /^\/wiki\/api\/v2\/spaces$/), respond: (r) => { const b = r.body as { key: string; name: string }; const s = { id: String(4096000 + spaces.length), key: b.key, name: b.name }; spaces.push(s); return res(200, s); } },
  ]);
  return { client, calls, projects, spaces };
}

const noSleep = async () => {};
const foreign = (key: string, name: string, type = 'software'): Proj => ({ id: String(900 + key.length), key, name, projectTypeKey: type, props: {} });

async function run(store: MemoryStore, client: ReturnType<typeof fakeSite>['client']) {
  setSetupEnqueuer(async () => {});
  const started = await startSetup(store, 'acc-1');
  return runSetup({ store, client, runId: started.runId!, sleep: noSleep });
}

test('first run creates ASF, ASFSD and the space ASF and saves them into the settings', async () => {
  const store = new MemoryStore();
  const site = fakeSite();
  const state = await run(store, site.client);
  assert.equal(state.status, 'done');
  assert.deepEqual(state.steps.map((s) => [s.id, s.status, s.created]), [['project', 'done', true], ['issueType', 'done', false], ['serviceDesk', 'done', true], ['requestType', 'done', false], ['space', 'done', true]]);
  const s = (await store.getLab('main'))!.settings;
  assert.equal(s.jiraProjectKey, 'ASF');
  assert.equal(s.serviceDeskProjectKey, 'ASFSD');
  assert.equal(s.confluenceSpaceKey, 'ASF');
  assert.equal(s.issueTypeId, '10001', 'Task, not the sub-task');
  assert.equal(s.requestTypeId, '32', 'Request hardware repair');
  assert.ok(s.serviceDeskId && s.jiraProjectId && s.confluenceSpaceId);
  assert.equal(site.calls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/project').length, 2);
});

test('a second run reuses everything and creates nothing', async () => {
  const store = new MemoryStore();
  const site = fakeSite();
  await run(store, site.client);
  const created = site.calls.filter((c) => c.method === 'POST').length;
  const again = await run(store, site.client);
  assert.equal(again.status, 'done');
  assert.ok(again.steps.every((s) => s.created !== true), JSON.stringify(again.steps));
  assert.equal(site.calls.filter((c) => c.method === 'POST').length, created);
  assert.equal(site.projects.length, 2);
  assert.equal(site.spaces.length, 1);
});

test('reuse also works when only the site remembers: the settings are gone but ASF carries our name and marker', async () => {
  const store = new MemoryStore();
  const site = fakeSite();
  await run(store, site.client);
  const lab = (await store.getLab('main'))!;
  await store.updateLabSettings('main', { reminderLeadDays: 14 }, lab.rowVersion);
  const again = await run(store, site.client);
  assert.equal(again.status, 'done');
  assert.equal(site.projects.length, 2);
  assert.equal((await store.getLab('main'))!.settings.jiraProjectKey, 'ASF');
});

test('another team project on the key is never touched: the app takes the next free key', async () => {
  const store = new MemoryStore();
  const site = fakeSite({ projects: [foreign('ASF', 'Someone else', 'business'), foreign('ASFSD', 'Other desk', 'service_desk')] });
  const state = await run(store, site.client);
  assert.equal(state.status, 'done');
  const s = (await store.getLab('main'))!.settings;
  assert.equal(s.jiraProjectKey, 'ASF2');
  assert.equal(s.serviceDeskProjectKey, 'ASFSD2');
  for (const c of site.calls) assert.ok(!(c.method !== 'GET' && /\/project\/ASF(SD)?(\/|$)/.test(c.path)), `wrote to a foreign project: ${c.method} ${c.path}`);
  assert.equal(site.projects.find((p) => p.key === 'ASF')!.name, 'Someone else');
});

test('without Confluence the space is skipped, the rest is done, and a later run finishes it', async () => {
  const store = new MemoryStore();
  const off = fakeSite({ confluence: false });
  const first = await run(store, off.client);
  assert.equal(first.status, 'done');
  const space = first.steps.find((x) => x.id === 'space')!;
  assert.equal(space.status, 'skipped');
  assert.equal(space.errorCode, 'confluence_not_connected');
  assert.equal((await store.getLab('main'))!.settings.confluenceSpaceKey, undefined);
  const on = fakeSite();
  on.projects.push(...off.projects);
  const second = await run(store, on.client);
  assert.equal(second.steps.find((x) => x.id === 'space')!.status, 'done');
  assert.equal((await store.getLab('main'))!.settings.confluenceSpaceKey, 'ASF');
});

test('a failed step is reported, its dependant waits, and starting again resumes without duplicates', async () => {
  const store = new MemoryStore();
  const site = fakeSite({ failDeskOnce: true });
  // all retries of the first POST hit 503 once; the in-run retry succeeds, so force a real failure with a permanent 403 first
  const real = site.client.request.bind(site.client);
  let deny = true;
  site.client.request = (async (r: AtlassianRequest) => (deny && r.method === 'POST' && r.path === '/rest/api/3/project' && (r.body as { projectTypeKey: string }).projectTypeKey === 'service_desk'
    ? { status: 403, json: { message: 'no' } } : real(r))) as typeof site.client.request;
  const first = await run(store, site.client);
  assert.equal(first.status, 'failed');
  assert.equal(first.steps.find((s) => s.id === 'serviceDesk')!.status, 'failed');
  assert.equal(first.steps.find((s) => s.id === 'serviceDesk')!.errorCode, 'no_permission');
  assert.equal(first.steps.find((s) => s.id === 'requestType')!.status, 'skipped');
  assert.equal(first.steps.find((s) => s.id === 'project')!.status, 'done');
  deny = false;
  const second = await run(store, site.client);
  assert.equal(second.status, 'done');
  assert.equal(site.projects.filter((p) => p.key === 'ASF').length, 1);
  assert.equal(site.projects.length, 2);
});

test('a double click on the button joins the run in progress; an old event for another run does nothing', async () => {
  const store = new MemoryStore();
  await ensureMainLab(store, fakeSite().client);
  let queued = 0;
  setSetupEnqueuer(async () => { queued++; });
  const a = await startSetup(store, 'acc-1');
  const b = await startSetup(store, 'acc-1');
  assert.equal(a.runId, b.runId);
  assert.equal(queued, 1);
  const site = fakeSite();
  await runSetup({ store, client: site.client, runId: 'setup-old', sleep: noSleep });
  assert.equal(site.calls.length, 0);
  assert.equal((await getSetupState(store)).status, 'queued');
});
