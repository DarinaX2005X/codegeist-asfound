import { createHash } from 'node:crypto';
import { AppError } from '../../domain/result';
import type { Booking, EvidenceEvent, Instrument, LabId, Method, Person, Project } from '../../domain/types';
import { getAtlassian, path } from '../../adapters/atlassian/client';
import type { Store } from '../../store/store';
import { requireLab } from '../lab/labs';
import { day, decimal, instant, readCsv, type Issue, type Row } from './csv';

const columns = {
  instruments: 'id,name,model,serial,location,kind,calibration_due,calibration_interval_days',
  parameters: 'instrument,parameter_key,label,unit,points,acceptance_limit',
  runs: 'instrument,start,end,owner,project,method,samples,status',
  evidence: 'instrument,kind,check_code,measured_at,parameter,point,as_found,as_left',
};
const kinds = ['hplc', 'balance', 'pipette', 'incubator', 'plate_reader', 'qpcr', 'ph_meter', 'centrifuge', 'other'];
const key = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const digest = (...parts: string[]) => 'csv-' + createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
const list = (s: string) => s.split(';').map(v => v.trim());
const error = (errors: Issue[], row: Row, column: string, message: string) => {
  errors.push({ file: row.file, line: row.line, column, message });
};
type Input = { kind: 'instruments' | 'runs' | 'evidence'; csv: string; parametersCsv?: string; commit?: boolean; previewId?: string };

// Preview and commit go through exactly the same validation. Only append historical data.
// Failures go through the normal evidence workflow, never around its lock and review.
export async function importCsv(store: Store, labId: LabId, accountId: string | null, input: Input, now = new Date()) {
  if (labId !== 'main') throw new AppError('invalid_input', 'Switch to your site lab before importing.');
  const { kind } = input;
  if (!['instruments', 'runs', 'evidence'].includes(kind)) throw new AppError('invalid_input', 'Choose instruments, runs or evidence.');
  const lab = await requireLab(store, labId);
  const errors: Issue[] = [];
  const read = (file: keyof typeof columns, raw: unknown) => readCsv(file, raw, columns[file].split(','), errors);
  const rows = read(kind, input.csv);
  const existing = new Map((await store.listInstruments(labId)).map(i => [i.id, i]));
  const instruments = new Map<string, Instrument>();
  const methods = new Map<string, Method>(), people = new Map<string, Person>(), projects = new Map<string, Project>();
  const bookings: Booking[] = [], evidence: EvidenceEvent[] = [];
  const preview: { instrument: string; record: string; detail: string }[] = [];
  const warnings = new Set<string>();
  const invalid = (row: Row, column: string, message: string) => error(errors, row, column, message);
  const unique = new Set<string>();
  const checkUnique = (r: Row, col: string, id: string) => {
    if (unique.has(id)) invalid(r, col, 'This record appears more than once.');
    unique.add(id);
  };
  const date = (r: Row, col: string) => {
    const time = instant(r.fields[col], lab.timeZone);
    if (!time) invalid(r, col, 'Use a valid date and time in ' + lab.timeZone + ' or ISO time with an offset.');
    else if (Date.parse(time) > now.getTime()) invalid(r, col, 'Import only historical records. Use Bookings to reserve a future slot.');
    return time;
  };

  if (kind === 'instruments') {
    const taken = new Set([...existing.keys()].map(k => k.toLowerCase()));
    for (const r of rows) {
      const f = r.fields;
      if (!key.test(f.id)) invalid(r, 'id', 'Use up to 64 letters, digits, dots, underscores or hyphens. Start with a letter or digit.');
      if (taken.has(f.id.toLowerCase())) invalid(r, 'id', 'This instrument already exists in the site lab.');
      checkUnique(r, 'id', f.id.toLowerCase());
      if (!f.name) invalid(r, 'name', 'Give the instrument a name.');
      for (const [col, max] of Object.entries({ name:200, model:200, serial:100, location:200, asset_key:64 })) {
        if (f[col]?.length > max) invalid(r, col, 'Use up to ' + max + ' characters.');
      }
      if (!kinds.includes(f.kind)) invalid(r, 'kind', 'Choose ' + kinds.join(', ') + '.');
      if (!day(f.calibration_due)) invalid(r, 'calibration_due', 'Use YYYY-MM-DD.');
      const interval = decimal(f.calibration_interval_days);
      if (!Number.isInteger(interval) || interval < 1 || interval > 36500) invalid(r, 'calibration_interval_days', 'Use a whole number of days between 1 and 36,500.');
      instruments.set(f.id, { id:f.id, labId, name:f.name, model:f.model, serial:f.serial, location:f.location, kind:f.kind as Instrument['kind'],
        calibrationDue:f.calibration_due, calibrationIntervalDays:interval, maintenanceDue:null, assetsObjectKey:f.asset_key || null,
        parameters:[], checks:[], rowVersion:1, status:'in_service', lockReason:null, lockedByDeviationId:null });
    }
    for (const r of read('parameters', input.parametersCsv)) {
      const f = r.fields, i = instruments.get(f.instrument);
      if (!i) { invalid(r, 'instrument', 'Use the exact ID from the instruments file.'); continue; }
      const k = f.parameter_key;
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(k) || Object.hasOwn(Object.prototype,k)) invalid(r, 'parameter_key', 'Start with a lowercase letter. Use lowercase letters, digits and underscores only.');
      if (i.parameters.some(p => p.key === k)) invalid(r, 'parameter_key', 'Use one row per parameter, with all points in the points column.');
      if (!f.label || f.label.length > 160) invalid(r, 'label', 'Give the parameter a label of up to 160 characters.');
      if (!f.unit || f.unit.length > 32) invalid(r, 'unit', 'Specify the unit used to measure the error.');
      const points = f.points ? list(f.points).map(decimal).sort((a,b) => a-b) : [];
      if (points.some(p => !Number.isFinite(p)) || points.length !== new Set(points).size || points.length > 100) invalid(r, 'points', 'Give up to 100 distinct numbers separated by semicolons.');
      const acceptanceLimit = decimal(f.acceptance_limit);
      if (!Number.isFinite(acceptanceLimit) || acceptanceLimit <= 0) invalid(r, 'acceptance_limit', 'Use a positive number.');
      i.parameters.push({ key:k, label:f.label, unit:f.unit, points, acceptanceLimit });
    }
    for (const r of rows) {
      const i = instruments.get(r.fields.id)!;
      if (!i.parameters.length) invalid(r, 'id', 'Add at least one parameter for ' + i.id + ' to the parameters file.');
      if (Buffer.byteLength(JSON.stringify(i.parameters)) > 6000) invalid(r, 'id', 'The parameters for this instrument exceed 6 KB.');
      preview.push({ instrument:i.id, record:i.name, detail:i.parameters.map(p => p.label + ' ±' + p.acceptanceLimit + ' ' + p.unit).join(', ') });
    }
  } else if (kind === 'runs') {
    const [storedMethods, storedPeople, storedProjects] = await Promise.all([store.listMethods(labId), store.listPeople(labId), store.listProjects(labId)]);
    const peopleByName = new Map(storedPeople.map(p => [p.name, p]));
    const takenProjects = new Set(storedProjects.map(p => p.key));
    const knownMethods = new Map(storedMethods.map(m => [m.id,m]));
    const runRows = new Map<string, Row>();
    for (const r of rows) {
      const f = r.fields, i = existing.get(f.instrument);
      if (!i) { invalid(r, 'instrument', 'Import this instrument first or check its ID.'); continue; }
      const start = date(r, 'start'), end = date(r, 'end');
      if (!start || !end) continue;
      if (start >= end) invalid(r, 'end', 'The run must end after it starts.');
      if (!['completed','no_show','cancelled'].includes(f.status)) invalid(r, 'status', 'Use completed, cancelled or no_show.');
      if (!f.owner || f.owner.length > 200) invalid(r, 'owner', 'Give the owner’s name in up to 200 characters.');
      if (storedPeople.filter(p => p.name === f.owner).length > 1) invalid(r, 'owner', 'Several lab users have that name. Use a distinct owner label.');
      const ownerId = peopleByName.get(f.owner)?.id || digest('owner', f.owner);
      if (!peopleByName.has(f.owner)) people.set(ownerId, { id:ownerId, labId, name:f.owner, accountId:null, role:'analyst', isSample:false });
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(f.project)) invalid(r, 'project', 'Use a project code of up to 32 letters, digits, underscores or hyphens.');
      if (!takenProjects.has(f.project)) projects.set(f.project, { key:f.project, labId, name:f.project, jiraProjectKey:null });
      const samples = list(f.samples).filter(Boolean);
      if (samples.some(s => s.length > 80) || samples.length > 200 || Buffer.byteLength(JSON.stringify(samples)) > 5000) invalid(r, 'samples', 'Use up to 200 sample IDs of 80 characters each, up to 5 KB in total.');
      if (f.method && !key.test(f.method)) invalid(r, 'method', 'Use a method code of up to 64 letters, digits, dots, underscores or hyphens.');
      const method = f.method ? knownMethods.get(f.method) || methods.get(f.method) || { labId, id:f.method, name:f.method, rowVersion:1, requirements:[] } as Method : null;
      if (method && !knownMethods.has(method.id)) methods.set(method.id, method);
      const setPoints: Booking['setPoints'] = {};
      for (const [col, value] of Object.entries(f)) {
        const match = /^(set_point_|tolerance_)(.*)$/.exec(col);
        if (!match || !value) continue;
        const k = match[2];
        if (!i.parameters.some(p => p.key === k)) { invalid(r, col, 'Unknown parameter on ' + i.id + '.'); continue; }
        if (match[1] === 'set_point_') {
          if (!Number.isFinite(decimal(value))) invalid(r,col,'Use a number or leave this blank for an unknown set point.');
          else setPoints[k] = decimal(value);
        } else {
          if (!method) { invalid(r,'method','Give the method code for this tolerance.'); continue; }
          const tolerance = value === 'not_used' ? value : decimal(value);
          if (tolerance !== 'not_used' && (!Number.isFinite(tolerance) || tolerance < 0)) { invalid(r,col,'Use a non-negative number or not_used.'); continue; }
          const req = method.requirements.find(q => q.parameterKey === k && (!q.instrumentIds || q.instrumentIds.includes(i.id)));
          if (req?.tolerance === tolerance) continue;
          if (req || knownMethods.has(method.id)) invalid(r,col,'This differs from the method on record. Use a new method code for a changed specification.');
          else method.requirements.push({ parameterKey:k, instrumentIds:[i.id], setPoint:null, tolerance });
        }
      }
      if (method && Buffer.byteLength(JSON.stringify(method.requirements)) > 6000) invalid(r,'method','Split this method by instrument. Its specifications exceed 6 KB.');
      if (!method || !method.requirements.length) warnings.add('Runs without method requirements stay in review when their instrument fails.');
      const id = digest('run', i.id, start, end);
      checkUnique(r, 'start', id);
      runRows.set(id,r);
      bookings.push({ id, labId, instrumentId:i.id, start, end, ownerId, projectKey:f.project, methodId:method?.id ?? null, samples,
        setPoints, status:f.status as Booking['status'], source:'csv', notes:'', displacedByDeviationId:null, createdByAccountId:accountId, rowVersion:1 });
      preview.push({ instrument:i.id, record:f.start + ', ' + f.owner, detail:[f.project, f.method, f.samples,
        ...i.parameters.flatMap(p => f['tolerance_' + p.key] ? [p.label + (f['tolerance_' + p.key] === 'not_used' ? ' unused' : ' ±' + f['tolerance_' + p.key] + ' ' + p.unit)] : [])].filter(Boolean).join(', ') });
    }
    if (bookings.length) {
      const from = bookings.map(b => b.start).sort()[0], to = bookings.map(b => b.end).sort().at(-1)!;
      const stored = await store.bookingsInRange(labId, from, to, [...new Set(bookings.map(b => b.instrumentId))]);
      const seen = [...stored];
      for (const b of bookings) {
        if (seen.some(v => v.instrumentId === b.instrumentId && ((v.start === b.start && v.end === b.end) ||
          (b.status === 'completed' && ['booked','completed'].includes(v.status) && v.start < b.end && v.end > b.start)))) {
          invalid(runRows.get(b.id)!, 'start', 'The time overlaps another run on ' + b.instrumentId + '.');
        }
        seen.push(b);
      }
    }
    if (people.size) warnings.add('New owner names become lab records without a linked Jira account.');
  } else {
    const histories = new Map<string, EvidenceEvent[]>();
    if (new Set(rows.map(r => r.fields.instrument)).size > 40) throw new AppError('invalid_input','Import evidence for up to 40 instruments at a time.');
    for (const r of rows) {
      const f = r.fields, i = existing.get(f.instrument);
      if (!i) { invalid(r,'instrument','Import this instrument first or check its ID.'); continue; }
      const p = i.parameters.find(v => v.key === f.parameter);
      if (!p) { invalid(r,'parameter','Use a parameter key from ' + i.id + '.'); continue; }
      const measuredAt = date(r,'measured_at');
      if (!measuredAt) continue;
      const point = f.point ? decimal(f.point) : null;
      if (point === null ? p.points.length : !p.points.includes(point)) invalid(r,'point','Use one calibrated point from the instrument.');
      if (f.kind !== 'check' && f.kind !== 'calibration') invalid(r,'kind','Use check or calibration.');
      if ((f.kind === 'check' && !f.check_code) || f.check_code.length > 32) invalid(r,'check_code','Give the check code in up to 32 characters.');
      const asFoundError = decimal(f.as_found), asLeftError = f.as_left ? decimal(f.as_left) : null;
      for (const [col, value] of Object.entries({ as_found:asFoundError, as_left:asLeftError })) {
        if (value !== null && !Number.isFinite(value)) invalid(r,col,'Use a signed number.');
        else if (value !== null && Math.abs(value) > p.acceptanceLimit) invalid(r,col,'Record a failing result on the instrument page so it opens an impact review.');
      }
      const usedReferenceIds = f.used_references ? [...new Set(list(f.used_references))] : [];
      if (usedReferenceIds.length > 20) invalid(r,'used_references','Use at most 20 references per result.');
      for (const ref of usedReferenceIds) {
        if (!existing.has(ref)) invalid(r,'used_references','Import reference ' + ref + ' first or check its ID.');
        if (ref === i.id) invalid(r,'used_references','An instrument cannot be its own reference.');
      }
      const id = digest('evidence', i.id, measuredAt, p.key, String(point));
      checkUnique(r, 'measured_at', id);
      if (!histories.has(i.id)) histories.set(i.id, await store.listEvidence(labId,i.id));
      if (histories.get(i.id)!.some(e => Date.parse(e.measuredAt) === Date.parse(measuredAt) && e.covers.some(c => c.parameterKey === p.key && (point === null || c.points === null || c.points.includes(point))))) invalid(r,'measured_at','Evidence already exists at this time and point.');
      evidence.push({ id, labId, instrumentId:i.id, kind:f.kind as EvidenceEvent['kind'], checkCode:f.check_code || undefined, measuredAt,
        recordedAt:now.toISOString(), recordedByAccountId:accountId, outcome:'pass', usedReferenceIds, covers:[{ parameterKey:p.key, points:point === null ? null : [point] }],
        results:[{ parameterKey:p.key, point, asFoundError, asLeftError }] });
      preview.push({ instrument:i.id, record:f.measured_at + ', ' + f.kind, detail:p.label + ' ' + f.as_found + ' ' + p.unit + (usedReferenceIds.length ? ' using ' + usedReferenceIds.join(', ') : '') });
    }
  }
  const previewId = digest(kind, input.csv, input.parametersCsv || '', lab.timeZone, JSON.stringify([...methods]), JSON.stringify([...people]), JSON.stringify([...projects]));
  const count = instruments.size + bookings.length + evidence.length;
  const commit = input.commit === true && !errors.length && count > 0;
  if (commit) {
    if (input.previewId !== previewId) throw new AppError('stale', 'Review the current file and lab settings before importing.');
    if (instruments.size) await store.insertInstruments([...instruments.values()]);
    if (people.size) await store.insertPeople([...people.values()]);
    if (projects.size) await store.insertProjects([...projects.values()]);
    if (methods.size) await store.insertMethods([...methods.values()]);
    if (bookings.length) await store.insertBookings(bookings);
    if (evidence.length) await store.insertEvidence(evidence);
  }
  return { previewId, created:commit ? count : 0, updated:0, count, preview:preview.slice(0,5), errors:errors.slice(0,100), errorCount:errors.length, warnings:[...warnings], instrumentId:preview[0]?.instrument, timeZone:lab.timeZone };
}

export async function findAssets(aql: unknown, client = getAtlassian()) {
  if (typeof aql !== 'string' || !aql.trim() || aql.length > 1000) throw new AppError('invalid_input','Enter an Assets query of up to 1,000 characters.');
  const workspaces = await client.request<{ values:{workspaceId:string}[] }>({ as:'user', product:'jira', method:'GET', path:'/rest/servicedeskapi/assets/workspace' });
  const id = workspaces.json?.values?.[0]?.workspaceId;
  if (!id) throw new AppError('not_configured','No Assets workspace is available to this account. Import an instruments CSV instead.');
  const response = await client.request<{ values:{objectKey:string;label:string}[] }>({ as:'user', product:'jira', method:'POST',
    path:path`/jsm/assets/workspace/${id}/v1/object/aql?maxResults=50`, body:{ qlQuery:aql.trim() } });
  if (response.status !== 200) throw new AppError('atlassian_error','Assets could not run this query. Check the query and your permissions or paste a CSV.');
  return { candidates:(response.json?.values ?? []).map(o => ({ id:o.objectKey, name:o.label })), created:0 };
}

