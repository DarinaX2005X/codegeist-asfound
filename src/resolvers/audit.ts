import type { Definitions } from './index';
import { getStore, type Store } from '../store';
import { AppError } from '../domain/result';
import type { LabId, Instrument, EvidenceEvent } from '../domain/types';
import { getAtlassian, type AtlassianClient } from '../adapters/atlassian/client';
import { updatePage, upsertReportPage, type PageProperty } from '../adapters/atlassian/confluence';
import { requireLab } from '../services/lab/labs';
import { stableId } from '../services/evidence/util';
import { dateTime, plainU, signedU } from '../report/format';
import { paramInfo, reasonSentence } from '../report/text';
import { h2, info, p, render, strong, table, type Part } from '../report/xml';

function section(title:string, columns:string[], rows:Part[][]) {
  return [h2(title), rows.length ? table(columns.map(label => ({ label })), rows, 'wide') : p('No records for this instrument.')];
}

function readings(instrument:Instrument, event:EvidenceEvent) {
  return event.results.map(result => {
    const parameter = instrument.parameters.find(q => q.key === result.parameterKey);
    const unit = parameter?.unit || '';
    const point = result.point === null ? '' : ' at ' + plainU(result.point, parameter?.setPointUnit || unit);
    const found = result.asFoundError === null ? 'no value' : signedU(result.asFoundError, unit);
    const left = result.asLeftError == null ? '' : ', left ' + signedU(result.asLeftError, unit);
    return (parameter?.label || result.parameterKey) + point + ', found ' + found + left;
  }).join('. ');
}

async function history(store:Store, labId:LabId, instrument:Instrument, zone:string) {
  const [evidence, bookings, people, deviations] = await Promise.all([
    store.listEvidence(labId, instrument.id),
    store.bookingsInRange(labId, '1000-01-01T00:00:00.000Z','9999-12-31T23:59:59.999Z',[instrument.id]),
    store.listPeople(labId),
    store.listDeviations(labId),
  ]);
  const names = new Map(people.map(person => [person.id,person.name]));
  const byAccount = new Map(people.filter(person=>person.accountId).map(person=>[person.accountId,person.name]));
  const person = (id:string|null) => id ? names.get(id) || byAccount.get(id) || id : '';
  const at = (iso:string|null) => iso ? dateTime(iso, zone) : '';
  const ids = new Set(bookings.map(b => b.id));
  const deviationRows:Part[][] = [], decisions:Part[][] = [], records:Part[][] = [];
  for (const d of deviations.sort((a,b)=>b.openedAt.localeCompare(a.openedAt))) {
    const runs = d.runs.filter(run => ids.has(run.bookingId)).sort((a,b)=>a.bookingId.localeCompare(b.bookingId));
    if (d.instrumentId !== instrument.id && !runs.length && d.id !== instrument.lockedByDeviationId) continue;
    deviationRows.push([strong(d.number), d.instrumentId, d.status, at(d.openedAt), at(d.closedAt), person(d.closedBy)]);
    for (const r of runs) {
      const reasons = r.reasons.map(reason=>reasonSentence(reason,paramInfo(instrument.parameters.find(q=>q.key===reason.parameterKey),reason.unit)));
      decisions.push([d.number, r.bookingId, person(r.ownerId), strong(r.verdict), reasons.join(' '),
        r.disposition || (r.verdict === 'affected' ? 'Pending review' : ''), r.justification, [person(r.decidedBy),at(r.decidedAt)].filter(Boolean).join(', ')]);
    }
    for (const a of d.artifacts) {
      if (a.ownerId && !runs.some(r=>r.ownerId===a.ownerId && r.projectKey===a.projectKey)) continue;
      const label = {owner_issue:'Owner issue',jsm_request:'Repair request',confluence_report:'Impact report',audit_page:'Instrument history',reminder:'Reminder'}[a.kind];
      records.push([d.number, label, person(a.ownerId), a.projectKey || '', a.status, a.externalKey || a.errorCode || '']);
    }
  }
  const ordered = evidence.sort((a,b)=>b.measuredAt.localeCompare(a.measuredAt) || a.id.localeCompare(b.id));
  const storage = render([
    info([p(strong(instrument.id), ' ', instrument.name, '. Calibration due ', instrument.calibrationDue, '. ',
      instrument.maintenanceDue ? 'Maintenance due ' + instrument.maintenanceDue + '. ' : '', instrument.lockReason || ''),
      p(labId==='sample' ? 'Sample lab. ' : '', 'Times use ',zone,'. This page reflects the records at publication.')]),
    p([instrument.model, instrument.serial && 'Serial ' + instrument.serial, instrument.location].filter(Boolean).join(', ')),
    ...section('Deviations',['Deviation','Trigger instrument','Status','Opened','Closed','Closed by'], deviationRows),
    ...section('Run decisions',['Deviation','Run','Owner','Finding','Reason','Decision','Justification','Recorded by and when'],decisions),
    ...section('Owner issues, repair requests and reports',['Deviation','Record','Owner','Project','Status','Key or error'],records),
    ...section('Calibration and checks',['Measured','Record','Outcome','Errors','References','Certificate','Recorded by'],ordered.map(e=>[
      at(e.measuredAt),e.checkCode || e.kind, e.kind==='calibration' && !e.results.length && !e.covers.length ? 'Awaiting results' : e.outcome,
      readings(instrument,e), (e.usedReferenceIds || []).join(', '), e.certificateRef || '', person(e.recordedByAccountId),
    ])),
    ...section('Bookings and runs',['Run','Start','End','Owner','Project','Method','Samples','Status'],bookings.map(b=>[
      b.id, at(b.start),at(b.end),person(b.ownerId),b.projectKey,b.methodId || '',b.samples.join(', '), b.displacedByDeviationId ? 'Displaced' : b.status,
    ])),
  ]);
  return storage;
}

interface Page {
  id:string;
  title:string;
  version?:{number:number};
  body?:{ storage?:{ value?:string } };
  _links?:{ base?:string; webui?:string };
}

// Confluence rewrites attributes and HTML layout. Compare the ordered text in each
// paragraph and each table cell to avoid a new version when nothing changed.
function textContent(s:string) {
  return s.replace(/<\/(?:p|td|th|h2)>/gi,'\u001f').replace(/<[^>]+>/g,'')
    .replace(/&nbsp;|&#160;/g,' ').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'")
    .replace(/\s+/g,' ').replace(/ *\u001f+ */g,'\u001f').trim();
}

export async function publishAudit(store:Store, client:AtlassianClient, labId:LabId, instrumentId:unknown) {
  if (typeof instrumentId !== 'string' || !instrumentId.trim()) throw new AppError('invalid_input','Choose an instrument for the history page.');
  const [instrument, lab] = await Promise.all([store.getInstrument(labId,instrumentId), requireLab(store,labId)]);
  if (!instrument) throw new AppError('not_found','This instrument is no longer in this lab.');
  const site = labId === 'main' ? lab : await store.getLab('main');
  const spaceId = site?.settings.confluenceSpaceId;
  if (!spaceId) throw new AppError('not_configured','Choose a Confluence space in Settings, then publish the instrument history again.');
  const storage = await history(store,labId,instrument,lab.timeZone);
  const title = (lab.isSample ? '[Sample lab] ' : '') + instrument.id + ' instrument history';
  const opKey = stableId('audit',labId,instrument.id,spaceId);
  const property:PageProperty = { v:1, labId, instrumentId:instrument.id, kind:'audit_pack', opKey };
  const result = await upsertReportPage(client,'user',{ spaceId,title,storage,property },opKey.slice(-8));
  if (!result.ok) throw new AppError('atlassian_error',result.message,{retryable:result.retry});
  const read = async () => {
    const r = await client.request<Page>({ as:'user', product:'confluence', method:'GET',
      path:'/wiki/api/v2/pages/' + encodeURIComponent(result.id) + '?body-format=storage' });
    if (r.status !== 200 || r.json?.id !== result.id || !r.json.body?.storage?.value) {
      throw new AppError('atlassian_error','Could not verify the published Confluence page. Check your access before retrying.');
    }
    return r.json;
  };
  let back = await read();
  if (result.reused && textContent(back.body!.storage!.value!) !== textContent(storage)) {
    const oldVersion = back.version?.number;
    const updated = await updatePage(client,'user',result.id,null,storage,'Refresh instrument history from Asfound');
    if (!updated.ok) throw new AppError('atlassian_error',updated.message,{retryable:updated.retry});
    back = await read();
    if (oldVersion && (back.version?.number ?? 0) <= oldVersion) throw new AppError('atlassian_error','Confluence did not confirm the updated history version. Refresh before retrying.');
  }
  const url = back._links?.webui ? (back._links.base || '') + back._links.webui : result.url || '/wiki/pages/viewpage.action?pageId=' + encodeURIComponent(result.id);
  return { url, title:back.title };
}

export const definitions:Definitions = {
  'audit.publish':async ({labId,payload,accountId})=>{
    if (!accountId) throw new AppError('forbidden','Sign in to publish an instrument history page.');
    return publishAudit(await getStore(),getAtlassian(),labId,payload.instrumentId);
  },
};
