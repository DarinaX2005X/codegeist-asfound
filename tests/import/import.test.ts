import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingClient } from '../../src/adapters/atlassian/client';
import { recordEvidence } from '../../src/services/evidence/record';
import { findAssets, importCsv } from '../../src/services/import';
import { instant, readCsv, type Issue } from '../../src/services/import/csv';
import { MemoryStore } from '../../src/store/memory-store';
import { templates } from '../../ui/src/routes/import/templates';

const now = new Date('2026-12-01T00:00:00Z');
const instrument = { kind:'instruments' as const, csv:templates.instruments, parametersCsv:templates.parameters };
const runs = { kind:'runs' as const, csv:templates.runs };
const evidence = { kind:'evidence' as const, csv:templates.evidence };

async function lab() {
  const store = new MemoryStore();
  await store.upsertLab({ id:'main', name:'Lab', timeZone:'Europe/Berlin', rowVersion:1, isSample:false, settings:{ reminderLeadDays:7 } });
  return store;
}

type Payload = Parameters<typeof importCsv>[3];
async function commit(store:MemoryStore,input:Payload) {
  const preview = await importCsv(store,'main','lab-manager',input,now);
  assert.deepEqual(preview.errors,[]);
  assert.equal(preview.created,0);
  const saved = await importCsv(store,'main','lab-manager',{ ...input, commit:true, previewId:preview.previewId },now);
  assert.deepEqual(saved.errors,[]);
  assert.equal(saved.created, preview.count);
  return saved;
}

test('The actual templates feed a point-specific impact assessment with two different method limits', async () => {
  const store = await lab();
  assert.equal((await commit(store,instrument)).created,1);
  assert.equal((await commit(store,runs)).created,2);
  assert.equal((await commit(store,evidence)).created,1);
  const result = await recordEvidence(store,'main',{
    instrumentId:'OV-42', kind:'calibration', measuredAt:'2026-05-11T03:00:00Z',
    results:[{ parameterKey:'temp', point:40, asFoundError:1.4, asLeftError:0.2 }],
  },'lab-manager',now.toISOString());
  assert.equal(result.assessment?.summary.affected,1);
  assert.equal(result.assessment?.summary.cleared,1);
  assert.equal(result.assessment?.windowStart,'2026-05-07T06:00:00.000Z');
  assert.deepEqual(result.assessment?.runs[0].samples,['B170','B171']);
  assert.equal(result.assessment?.runs[1].reasons[0].tolerance,2);
  assert.equal((await store.listInstruments('sample')).length,0);
});

test('CSV quoting preserves escaped quotes, embedded commas, CRLF, empty end values and original record lines', () => {
  const issues:Issue[] = [];
  const rows = readCsv('runs','\uFEFFid,name,note\r\n42,"Test, ""A""\r\ncontinued",\r\n43,second,x\r\n',['name'],issues);
  assert.deepEqual(issues,[]);
  assert.equal(rows[0].fields.name,'Test, "A"\ncontinued');
  assert.equal(rows[0].fields.note,'');
  assert.equal(rows[1].line,4);
  for (const data of ['id,id\n1,2','id\n"oops','id,n\n1,2,3','id\n1"2','id\n"hi"x','id\n']) {
    const errors:Issue[] = [];
    readCsv('runs',data,['id'],errors);
    assert.ok(errors.length,data);
  }
});

test('Local times honour the lab zone, reject gaps, impossible dates and invalid hours', () => {
  assert.equal(instant('2026-03-29 02:30','Europe/Berlin'),null);
  assert.equal(instant('2026-02-29T09:00Z','Europe/Berlin'),null);
  assert.equal(instant('2026-01-01T24:00Z','Europe/Berlin'),null);
  assert.equal(instant('2026-01-01T08:30:00.053+01:00','UTC'),'2026-01-01T07:30:00.053Z');
  assert.equal(instant('2026-01-01 08:30:00.053','Europe/Berlin'),'2026-01-01T07:30:00.053Z');
});

test('No writes on a malformed second row, even with commit requested', async () => {
  const store = await lab();
  await commit(store,instrument);
  const broken = runs.csv.replace('40,2,completed','40,-2,completed').replace('2026-05-10 16:00','2026-05-10 13:00');
  const result = await importCsv(store,'main','a',{ ...runs, csv:broken, commit:true },now);
  assert.equal(result.created,0);
  assert.deepEqual(result.errors.map(e=>[e.line,e.column]),[[3,'end'],[3,'tolerance_temp']]);
  assert.deepEqual(await store.listPeople('main'),[]);
  assert.deepEqual(await store.listMethods('main'),[]);
  assert.deepEqual(await store.listProjects('main'),[]);
  assert.deepEqual(await store.bookingsInWindow('main','OV-42',null,now.toISOString()),[]);
});

test('Preview is bound to input. No accidental import into sample or replay of existing records', async () => {
  const store = await lab();
  const preview = await importCsv(store,'main','u',instrument,now);
  assert.deepEqual(await store.listInstruments('main'),[]);
  await assert.rejects(importCsv(store,'main','u',{...instrument,commit:true,previewId:preview.previewId,csv:instrument.csv.replace('Room 2','Room 1')},now),{code:'stale'});
  await assert.rejects(importCsv(store,'sample','u',instrument,now),{code:'invalid_input'});
  for (const payload of [instrument,runs,evidence]) {
    await commit(store,payload);
    const replay = await importCsv(store,'main','u',payload,now);
    assert.ok(replay.errors.length);
  }
});

test('Broken parameters, inconsistent method tolerances, future runs and failures are rejected', async () => {
  const store = await lab();
  for (const wrong of ['25;NaN','25;','25;25']) {
    const p = await importCsv(store,'main','u',{...instrument,parametersCsv:templates.parameters.replace('25;40;60',wrong)},now);
    assert.equal(p.errors[0].column,'points');
  }
  await commit(store,instrument);
  for (const [payload,column] of [
    [{...runs,csv:runs.csv.replace('M-44','M-12')},'tolerance_temp'],
    [{...runs,csv:runs.csv.replaceAll('2026','2028')},'start'],
    [{...evidence,csv:evidence.csv.replace('0.2','1.4')},'as_found'],
    [{...evidence,csv:evidence.csv.replace(',40,',',42,')},'point'],
  ] as const) {
    const r = await importCsv(store,'main','u',payload,now);
    assert.equal(r.errors[0].column,column);
  }
});

test('Assets returns candidates only and respects the caller’s access', async () => {
  const { client,calls } = recordingClient([
    { match:r=>r.method==='GET',respond:()=>({status:200,json:{values:[{workspaceId:'ws'}]}}) },
    { match:r=>r.method==='POST',respond:()=>({status:200,json:{values:[{objectKey:'LAB-42',label:'Incubator'}]}}) },
  ]);
  assert.deepEqual(await findAssets('Name IS NOT EMPTY',client),{created:0,candidates:[{id:'LAB-42',name:'Incubator'}]});
  assert.ok(calls.every(r=>r.as==='user'));
  assert.deepEqual(calls[1].body,{qlQuery:'Name IS NOT EMPTY'});
  await assert.rejects(findAssets('Name IS NOT EMPTY',recordingClient().client),{ code:'not_configured' });
});


test('Historical references propagate through the engine and reject self and unknown links', async () => {
  const store = await lab();
  await commit(store,instrument);
  await commit(store,runs);
  for (const id of ['OV-42','REF-1']) {
    const attempt = await importCsv(store,'main','actor',{ ...evidence, csv:evidence.csv+id },now);
    assert.equal(attempt.errors[0].column,'used_references');
  }
  await commit(store,{ ...instrument, csv:instrument.csv.replace('OV-42','REF-1'), parametersCsv:templates.parameters.replace('OV-42','REF-1') });
  await commit(store,{ ...evidence, csv:evidence.csv+'REF-1' });
  const failure = await recordEvidence(store,'main',{
    instrumentId:'REF-1', kind:'calibration', measuredAt:'2026-05-12T08:00:00Z',
    results:[{ parameterKey:'temp', point:40, asFoundError:1.4 }],
  },'lab-manager',now.toISOString());
  const child = failure.assessment?.chain?.levels.find(l=>l.instrumentId==='OV-42');
  assert.equal(child?.questionedBy,'REF-1');
  assert.equal(child?.assessment?.summary.affected,1);
  assert.equal(child?.assessment?.summary.cleared,1);
});
