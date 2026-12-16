import { RECORD_PROPERTY_KEY } from '../../src/domain/forge-keys';
import test from 'node:test';
import assert from 'node:assert/strict';
import { getAtlassian, recordingClient, setAtlassian } from '../../src/adapters/atlassian/client';
import { fakeAtlassian } from '../../scripts/judge/fake-atlassian';
import { MemoryStore, setStore } from '../../src/store';
import { loadSampleLab } from '../../src/sample';
import { definitions, publishAudit } from '../../src/resolvers/audit';

async function fixture() {
  const store = new MemoryStore();
  await store.upsertLab({id:'main',name:'Main',timeZone:'UTC',isSample:false,rowVersion:1,
    settings:{reminderLeadDays:14,confluenceSpaceId:'7000'}});
  await loadSampleLab(store,new Date('2026-12-15T18:00:00.000Z'));
  const fake = fakeAtlassian();
  setStore(store);
  setAtlassian(fake.client);
  const publish = (instrumentId:string,accountId:string|null='judge-account') => definitions['audit.publish']({
    labId:'sample', payload:{instrumentId}, accountId, context:{},
  }) as Promise<{url:string;title:string}>;
  return {store,fake,publish};
}

test('An instrument history is read back, reused without writes, and refreshed on a new result', async ()=>{
  const {store,fake,publish} = await fixture();
  const first = await publish('INC-ST-1');
  assert.equal(first.title,'[Sample lab] INC-ST-1 instrument history');
  assert.equal(first.url,'https://judge.atlassian.net/wiki/spaces/LABQ/pages/1001');
  assert.equal(fake.pages.length,1);
  const page = fake.pages[0];
  assert.equal(page.spaceId,'7000');
  assert.match(page.body,/DEV-001/);
  assert.match(page.body,/SAMPLE-CERT-INC-ST-1-160/);
  assert.match(page.body,/found \+1.3.*left \+0.4/);
  for (const disposition of ['accept','retest','discard']) assert.ok(page.body.includes(disposition));
  assert.ok(page.body.includes('Bookings and runs'));
  assert.equal((page.properties[RECORD_PROPERTY_KEY] as {kind:string}).kind,'audit_pack');
  assert.deepEqual(await publish('INC-ST-1'),first);
  assert.equal(page.version,1);
  await store.insertEvidence([{
    labId:'sample',id:'escaped',instrumentId:'INC-ST-1',kind:'check',checkCode:'New <check>',
    measuredAt:'2026-12-16T00:00:00.000Z',recordedAt:'2026-12-16T01:00:00.000Z',recordedByAccountId:'a',
    results:[],covers:[{parameterKey:'temperature_mapping',points:null}],outcome:'pass',
    certificateRef:'&"><script>bad()</script>',usedReferenceIds:['REFERENCE-1'],
  }]);
  assert.deepEqual(await publish('INC-ST-1'),first);
  assert.equal(page.version,2);
  assert.match(page.body,/New &lt;check&gt;/);
  assert.ok(page.body.includes('REFERENCE-1'));
  assert.doesNotMatch(page.body,/<script>/);
  assert.equal(fake.created().pages,1);
  assert.equal(fake.calls.filter(r=>r.method==='PUT').length,1);
  assert.ok(fake.calls.every(r=>r.as==='user' && r.product==='confluence'));
  assert.equal(fake.calls.at(-1)?.method,'GET');
});

test('A colliding title is left alone, and only the app-owned page is reused', async ()=>{
  const {fake,publish} = await fixture();
  fake.pages.push({id:'101',spaceId:'7000',title:'[Sample lab] HPLC-3 instrument history',version:9,body:'Manual record',properties:{}});
  const page = await publish('HPLC-3');
  assert.match(page.title,/HPLC-3 instrument history \(.+\)/);
  assert.ok(fake.pages[1].body.includes('Awaiting results'));
  assert.equal((await publish('HPLC-3')).url,page.url);
  assert.equal(fake.pages[0].body,'Manual record');
  assert.equal(fake.pages[0].version,9);
  assert.equal(fake.pages.length,2);
});

test('Publishing requires a signed-in user, the main site destination and a valid instrument', async ()=>{
  const {store,fake,publish} = await fixture();
  await assert.rejects(publish('HPLC-3',null),{code:'forbidden'});
  await assert.rejects(publish('unknown'),{code:'not_found'});
  await store.updateLabSettings('main',{reminderLeadDays:14},1);
  await assert.rejects(publish('HPLC-3'),{code:'not_configured'});
  assert.equal(fake.calls.length,0);
  await store.updateLabSettings('main',{reminderLeadDays:14,confluenceSpaceId:'8000'},2);
  await publishAudit(store,getAtlassian(),'sample','HPLC-3');
  assert.equal(fake.pages[0].spaceId,'8000');
});

test('A Confluence refusal or a missing read-back is never reported as success', async ()=>{
  const {store} = await fixture();
  for (const status of [403,503,201]) {
    const {client} = recordingClient([{match:r=>r.method==='POST',respond:()=>({status,json:{id:'100'}})}]);
    await assert.rejects(publishAudit(store,client,'sample','HPLC-3'),{code:'atlassian_error'});
  }
});

