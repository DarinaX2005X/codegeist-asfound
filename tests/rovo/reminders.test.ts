import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeAtlassian } from '../../scripts/judge/fake-atlassian';
import { recordingClient, setAtlassian } from '../../src/adapters/atlassian/client';
import { whatsDue } from '../../src/rovo/actions';
import { setStore, MemoryStore } from '../../src/store';
import { dueList, sweep } from '../../src/triggers/due-sweep';
import { saveSettings } from '../../src/services/lab/settings';
import { lab, HPLC3 } from '../deviation/fixtures';

const today = new Date('2026-12-15T01:00:00Z'); // Dec 14 in New York
const main = lab('main', { reminderLeadDays: 14, jiraProjectId: '10300', issueTypeId: '10001' });
const instrument = { ...HPLC3, labId: 'main' as const, calibrationDue: '2026-12-13', maintenanceDue: '2026-12-28' };

test('no scheduled requests for a sample lab or before main lab admin opt-in', async () => {
  const store = new MemoryStore();
  await store.upsertLab(main);
  await store.upsertLab(lab('sample'));
  await store.insertInstruments([instrument, { ...instrument, labId: 'sample' }]);
  const site = fakeAtlassian();
  await sweep(store, site.client, today);
  assert.equal(site.calls.length, 0);
  const payload = { expectedVersion: 1, settings: { reminderEnabled:true } };
  await assert.rejects(saveSettings(store, 'sample', payload, site.client), { code:'invalid_input' });
  await assert.rejects(saveSettings(store, 'main', payload, site.client), { code:'forbidden' });
  const admin = recordingClient([{ match:r => r.as === 'user' && r.path.endsWith('permissions=ADMINISTER'),
    respond: () => ({ status:200, json:{ permissions:{ ADMINISTER:{ havePermission:true } } } }) }]);
  const result = await saveSettings(store, 'main', payload, admin.client);
  assert.equal(result.settings.reminderEnabled, true);
  assert.ok(!(await store.getLab('sample'))?.settings.reminderEnabled);
  await Promise.all([sweep(store, site.client, today), sweep(store, site.client, today)]);
  await sweep(store, site.client, today);
  assert.deepEqual(site.created(), { issues: 2, requests: 0, pages: 0 });
  const due = await dueList(store, main, [instrument], today, 14);
  assert.deepEqual(due.map(i => i.daysLeft), [-1, 14]);
  assert.ok(due.every(i => i.reminder?.status === 'created' && i.reminder.key?.startsWith('LABQ-')));
});

test('a configured service desk handles reminders as the app, never also a Jira issue', async () => {
  const store = new MemoryStore();
  const site = fakeAtlassian();
  setStore(store);
  setAtlassian(site.client);
  await store.upsertLab({ ...main, settings: { ...main.settings, serviceDeskId:'50', requestTypeId:'401', reminderEnabled:true } });
  await store.insertInstruments([instrument]);
  await sweep(store, site.client, today);
  await sweep(store, site.client, today);
  assert.deepEqual(site.created(), { issues: 0, requests: 2, pages: 0 });
  assert.ok(site.calls.every(r => r.as === 'app'));
  const output = await whatsDue({ lab:'main', withinDays:365 }, { principal:{ accountId:'worker' } });
  assert.ok(output.ok, output.message);
  const list = await dueList(store, main, [instrument], today, 14);
  assert.ok(list.every(item => item.reminder?.key?.startsWith('LABSD-') && item.reminder.status === 'created'));
  assert.equal((output.data as {today:string}).today.length, 10);
});

test('lost response to a POST cannot silently create a duplicate reminder', async () => {
  const store = new MemoryStore();
  await store.upsertLab({ ...main, settings: { ...main.settings, reminderEnabled:true } });
  const only = { ...instrument, maintenanceDue:null };
  await store.insertInstruments([only]);
  const outage = recordingClient([{ match:r => r.method === 'POST', respond:() => ({ status:503, json:null }) }]);
  await sweep(store, outage.client, today);
  await sweep(store, outage.client, today);
  assert.equal(outage.calls.length, 1);
  const [due] = await dueList(store, main, [only], today, 14);
  assert.equal(due.reminder?.status, 'failed');
});
