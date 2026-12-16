// Store on Forge SQL. Each invariant is one statement (no multi-statement transactions in @forge/sql 4.0.12).
import { sql, migrationRunner } from '@forge/sql';
import type {
  Artifact,
  Booking,
  Deviation,
  DeviationRun,
  DeviationStatus,
  EvidenceEvent,
  Instrument,
  Lab,
  LabId,
  LabSettings,
  Method,
  Person,
  Project,
  Reminder,
  StoredAssessment,
} from '../domain/types';
import { LAB_TABLES, MIGRATIONS } from './migrations';
import type { ArtifactPatch, CreateBookingResult, InstrumentStatusPatch, Store } from './store';

type Row = Record<string, unknown>;
type Param = string | number | boolean | null;

/** ISO 8601 -> 'YYYY-MM-DD HH:MM:SS.mmm' in UTC (DATETIME(3)). */
export const toSqlTime = (iso: string) => new Date(iso).toISOString().replace('T', ' ').replace('Z', '');
/** DATETIME string from Forge SQL (UTC) -> ISO 8601. */
export const fromSqlTime = (v: unknown) => (v === null || v === undefined ? null : new Date(`${String(v).replace(' ', 'T')}Z`).toISOString());
const t = (v: unknown) => fromSqlTime(v) as string;
const date = (v: unknown) => (v === null || v === undefined ? null : String(v).slice(0, 10));
const json = <T>(v: unknown): T => JSON.parse(String(v)) as T;
const bool = (v: unknown) => v === 1 || v === true || v === '1';

async function q(statement: string, ...params: Param[]): Promise<Row[]> {
  const r = await sql.prepare<Row>(statement).bindParams(...params).execute();
  return r.rows as Row[];
}
async function exec(statement: string, ...params: Param[]): Promise<number> {
  const r = await sql.prepare<{ affectedRows: number }>(statement).bindParams(...params).execute();
  return (r.rows as unknown as { affectedRows: number }).affectedRows;
}
/** Multi-row INSERT in chunks under the 1 MiB request limit. */
async function insertMany(table: string, columns: string[], rows: Param[][], tail = '') {
  const chunk = 100;
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const values = part.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    await exec(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values} ${tail}`, ...part.flat());
  }
}

let schemaReady: Promise<void> | null = null;
let runner = migrationRunner;
for (const [name, ddl] of MIGRATIONS) runner = runner.enqueue(name, ddl);

export async function runMigrations(): Promise<string[]> {
  return runner.run();
}

const rowToLab = (r: Row): Lab => ({ id: r.id as LabId, name: String(r.name), timeZone: String(r.time_zone), isSample: bool(r.is_sample), settings: json<LabSettings>(r.settings_json), rowVersion: Number(r.row_version) });
const rowToPerson = (r: Row): Person => ({ id: String(r.id), labId: r.lab_id as LabId, name: String(r.name), role: r.role as Person['role'], accountId: (r.account_id as string) ?? null, isSample: bool(r.is_sample) });
const rowToProject = (r: Row): Project => ({ key: String(r.project_key), labId: r.lab_id as LabId, name: String(r.name), jiraProjectKey: (r.jira_project_key as string) ?? null });
const rowToInstrument = (r: Row): Instrument => ({
  id: String(r.id), labId: r.lab_id as LabId, name: String(r.name), model: String(r.model), serial: String(r.serial), location: String(r.location),
  kind: r.kind as Instrument['kind'], status: r.status as Instrument['status'], lockReason: (r.lock_reason as string) ?? null,
  lockedByDeviationId: (r.locked_by_deviation_id as string) ?? null, calibrationIntervalDays: Number(r.calibration_interval_days),
  calibrationDue: date(r.calibration_due)!, maintenanceDue: date(r.maintenance_due), assetsObjectKey: (r.assets_object_key as string) ?? null,
  parameters: json(r.parameters_json), checks: json(r.checks_json), rowVersion: Number(r.row_version),
});
const rowToMethod = (r: Row): Method => ({ id: String(r.id), labId: r.lab_id as LabId, name: String(r.name), requirements: json(r.requirements_json), rowVersion: Number(r.row_version) });
const rowToBooking = (r: Row): Booking => ({
  id: String(r.id), labId: r.lab_id as LabId, instrumentId: String(r.instrument_id), ownerId: String(r.owner_id), projectKey: String(r.project_key),
  methodId: (r.method_id as string) ?? null, samples: json(r.samples_json), setPoints: json(r.set_points_json), start: t(r.start_at), end: t(r.end_at),
  status: r.status as Booking['status'], source: r.source as Booking['source'], notes: String(r.notes ?? ''),
  displacedByDeviationId: (r.displaced_by_deviation_id as string) ?? null, createdByAccountId: (r.created_by_account_id as string) ?? null, rowVersion: Number(r.row_version),
});
const rowToEvidence = (r: Row): EvidenceEvent => ({
  id: String(r.id), labId: r.lab_id as LabId, instrumentId: String(r.instrument_id), kind: r.kind as EvidenceEvent['kind'],
  checkCode: (r.check_code as string) ?? undefined, measuredAt: t(r.measured_at), recordedAt: t(r.recorded_at),
  recordedByAccountId: (r.recorded_by_account_id as string) ?? null, outcome: r.outcome as EvidenceEvent['outcome'],
  usedReferenceIds: r.reference_ids_json ? json<string[]>(r.reference_ids_json) : undefined,
  covers: json(r.covers_json), results: json(r.results_json), certificateRef: (r.certificate_ref as string) ?? undefined, note: (r.note as string) ?? undefined,
});
const rowToRun = (r: Row): DeviationRun => ({
  bookingId: String(r.booking_id), verdict: r.verdict as DeviationRun['verdict'], reasons: json(r.reasons_json), ownerId: String(r.owner_id),
  projectKey: String(r.project_key), disposition: (r.disposition as DeviationRun['disposition']) ?? null, justification: String(r.justification ?? ''),
  decidedBy: (r.decided_by as string) ?? null, decidedAt: fromSqlTime(r.decided_at), rowVersion: Number(r.row_version),
});
const rowToArtifact = (r: Row): Artifact => ({
  id: String(r.id), labId: r.lab_id as LabId, deviationId: (r.deviation_id as string) ?? null, kind: r.kind as Artifact['kind'], opKey: String(r.op_key),
  ownerId: (r.owner_id as string) ?? null, projectKey: (r.project_key as string) ?? null, status: r.status as Artifact['status'],
  leaseUntil: fromSqlTime(r.lease_until), externalKey: (r.external_key as string) ?? null, externalId: (r.external_id as string) ?? null,
  url: (r.url as string) ?? null, errorCode: (r.error_code as string) ?? null, errorMessage: (r.error_message as string) ?? null,
  attempts: Number(r.attempts), updatedAt: t(r.updated_at),
});

const bookingColumns = ['lab_id', 'id', 'instrument_id', 'owner_id', 'project_key', 'method_id', 'samples_json', 'set_points_json', 'start_at', 'end_at', 'status', 'source', 'notes', 'displaced_by_deviation_id', 'created_by_account_id', 'row_version'];
const bookingParams = (b: Booking): Param[] => [b.labId, b.id, b.instrumentId, b.ownerId, b.projectKey, b.methodId, JSON.stringify(b.samples), JSON.stringify(b.setPoints), toSqlTime(b.start), toSqlTime(b.end), b.status, b.source, b.notes, b.displacedByDeviationId, b.createdByAccountId, b.rowVersion];
const artifactColumns = ['lab_id', 'id', 'seq', 'deviation_id', 'kind', 'op_key', 'owner_id', 'project_key', 'status', 'lease_until', 'external_key', 'external_id', 'url', 'error_code', 'error_message', 'attempts', 'updated_at'];

export class SqlStore implements Store {
  ensureSchema(): Promise<void> {
    // Once per container: the install/upgrade consumer may not have run yet (upgrade events fire on major versions only).
    if (!schemaReady) schemaReady = runMigrations().then(() => undefined).catch((e) => { schemaReady = null; throw e; });
    return schemaReady;
  }

  async getLab(labId: LabId) { const r = await q('SELECT * FROM labs WHERE id = ?', labId); return r[0] ? rowToLab(r[0]) : null; }
  async upsertLab(lab: Lab) {
    await exec(`INSERT INTO labs (id, name, time_zone, is_sample, settings_json, row_version) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE name = VALUES(name), time_zone = VALUES(time_zone), is_sample = VALUES(is_sample), settings_json = VALUES(settings_json), row_version = row_version + 1`,
    lab.id, lab.name, lab.timeZone, lab.isSample, JSON.stringify(lab.settings), lab.rowVersion);
  }
  async updateLabSettings(labId: LabId, settings: LabSettings, expectedVersion: number) {
    const n = await exec('UPDATE labs SET settings_json = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?', JSON.stringify(settings), labId, expectedVersion);
    return n === 1 ? this.getLab(labId) : null;
  }
  async deleteLab(labId: LabId) {
    const counts: Record<string, number> = {};
    for (const table of LAB_TABLES) counts[table] = await exec(`DELETE FROM ${table} WHERE lab_id = ?`, labId);
    counts.labs = await exec('DELETE FROM labs WHERE id = ?', labId);
    return counts;
  }

  async listPeople(labId: LabId) { return (await q('SELECT * FROM people WHERE lab_id = ? ORDER BY name', labId)).map(rowToPerson); }
  async insertPeople(people: Person[]) {
    await insertMany('people', ['lab_id', 'id', 'name', 'role', 'account_id', 'is_sample'], people.map((p) => [p.labId, p.id, p.name, p.role, p.accountId, p.isSample]));
  }
  async listProjects(labId: LabId) { return (await q('SELECT * FROM projects WHERE lab_id = ? ORDER BY project_key', labId)).map(rowToProject); }
  async insertProjects(projects: Project[]) {
    await insertMany('projects', ['lab_id', 'project_key', 'name', 'jira_project_key'], projects.map((p) => [p.labId, p.key, p.name, p.jiraProjectKey]));
  }

  async listInstruments(labId: LabId) { return (await q('SELECT * FROM instruments WHERE lab_id = ? ORDER BY id', labId)).map(rowToInstrument); }
  async getInstrument(labId: LabId, id: string) { const r = await q('SELECT * FROM instruments WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? rowToInstrument(r[0]) : null; }
  async insertInstruments(instruments: Instrument[]) {
    await insertMany('instruments',
      ['lab_id', 'id', 'name', 'model', 'serial', 'location', 'kind', 'status', 'lock_reason', 'locked_by_deviation_id', 'calibration_interval_days', 'calibration_due', 'maintenance_due', 'assets_object_key', 'parameters_json', 'checks_json', 'row_version'],
      instruments.map((i) => [i.labId, i.id, i.name, i.model, i.serial, i.location, i.kind, i.status, i.lockReason, i.lockedByDeviationId, i.calibrationIntervalDays, i.calibrationDue, i.maintenanceDue, i.assetsObjectKey, JSON.stringify(i.parameters), JSON.stringify(i.checks), i.rowVersion]));
  }
  async updateInstrumentStatus(labId: LabId, id: string, patch: InstrumentStatusPatch, expectedVersion: number) {
    const n = await exec('UPDATE instruments SET status = ?, lock_reason = ?, locked_by_deviation_id = ?, row_version = row_version + 1 WHERE lab_id = ? AND id = ? AND row_version = ?',
      patch.status, patch.lockReason, patch.lockedByDeviationId, labId, id, expectedVersion);
    return n === 1 ? this.getInstrument(labId, id) : null;
  }
  async updateInstrumentDue(labId: LabId, id: string, calibrationDue: string, expectedVersion: number) {
    const n = await exec('UPDATE instruments SET calibration_due = ?, row_version = row_version + 1 WHERE lab_id = ? AND id = ? AND row_version = ?', calibrationDue, labId, id, expectedVersion);
    return n === 1 ? this.getInstrument(labId, id) : null;
  }

  async listMethods(labId: LabId) { return (await q('SELECT * FROM methods WHERE lab_id = ? ORDER BY id', labId)).map(rowToMethod); }
  async insertMethods(methods: Method[]) {
    await insertMany('methods', ['lab_id', 'id', 'name', 'requirements_json', 'row_version'], methods.map((m) => [m.labId, m.id, m.name, JSON.stringify(m.requirements), m.rowVersion]));
  }

  async getBooking(labId: LabId, id: string) { const r = await q('SELECT * FROM bookings WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? rowToBooking(r[0]) : null; }
  async bookingsInWindow(labId: LabId, instrumentId: string, from: string | null, to: string) {
    const rows = from === null
      ? await q(`SELECT * FROM bookings WHERE lab_id = ? AND instrument_id = ? AND start_at <= ? AND status NOT IN ('cancelled','no_show') ORDER BY start_at, id`, labId, instrumentId, toSqlTime(to))
      : await q(`SELECT * FROM bookings WHERE lab_id = ? AND instrument_id = ? AND start_at <= ? AND end_at >= ? AND status NOT IN ('cancelled','no_show') ORDER BY start_at, id`, labId, instrumentId, toSqlTime(to), toSqlTime(from));
    return rows.map(rowToBooking);
  }
  async bookingsInRange(labId: LabId, from: string, to: string, instrumentIds?: string[]) {
    if (instrumentIds && instrumentIds.length === 0) return [];
    const inList = instrumentIds ? ` AND instrument_id IN (${instrumentIds.map(() => '?').join(', ')})` : '';
    const rows = await q(`SELECT * FROM bookings WHERE lab_id = ? AND start_at <= ? AND end_at >= ?${inList} ORDER BY start_at, id`, labId, toSqlTime(to), toSqlTime(from), ...(instrumentIds ?? []));
    return rows.map(rowToBooking);
  }
  async insertBookings(bookings: Booking[]) { await insertMany('bookings', bookingColumns, bookings.map(bookingParams)); }
  async createBookingIfFree(b: Booking, dueOnOrAfter: string): Promise<CreateBookingResult> {
    const n = await exec(`INSERT INTO bookings (${bookingColumns.join(', ')})
      SELECT ${bookingColumns.map(() => '?').join(', ')} FROM instruments i
      WHERE i.lab_id = ? AND i.id = ? AND i.status = 'in_service' AND i.calibration_due >= ?
        AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.lab_id = ? AND x.instrument_id = ? AND x.status IN ('booked','completed') AND x.start_at < ? AND x.end_at > ?)`,
    ...bookingParams(b), b.labId, b.instrumentId, dueOnOrAfter, b.labId, b.instrumentId, toSqlTime(b.end), toSqlTime(b.start));
    if (n === 1) return { created: true, booking: b };
    // Refused: read back why (the reason the person sees).
    const i = await this.getInstrument(b.labId, b.instrumentId);
    if (!i) return { created: false, refusal: { code: 'not_found' } };
    if (i.status === 'locked') return { created: false, refusal: { code: 'locked', lockReason: i.lockReason, deviationId: i.lockedByDeviationId } };
    if (i.status === 'out_of_service' || i.status === 'retired') return { created: false, refusal: { code: i.status } };
    if (i.calibrationDue < dueOnOrAfter) return { created: false, refusal: { code: 'overdue', calibrationDue: i.calibrationDue } };
    const c = await q(`SELECT * FROM bookings WHERE lab_id = ? AND instrument_id = ? AND status IN ('booked','completed') AND start_at < ? AND end_at > ? ORDER BY start_at LIMIT 1`,
      b.labId, b.instrumentId, toSqlTime(b.end), toSqlTime(b.start));
    if (c[0]) return { created: false, refusal: { code: 'overlap', conflict: rowToBooking(c[0]) } };
    return this.createBookingIfFree(b, dueOnOrAfter); // the conflict disappeared between the two statements
  }
  async updateBooking(b: Booking, expectedVersion: number) {
    const n = await exec(`UPDATE bookings SET owner_id = ?, project_key = ?, method_id = ?, samples_json = ?, set_points_json = ?, start_at = ?, end_at = ?, status = ?, notes = ?, displaced_by_deviation_id = ?, row_version = row_version + 1
      WHERE lab_id = ? AND id = ? AND row_version = ?`,
    b.ownerId, b.projectKey, b.methodId, JSON.stringify(b.samples), JSON.stringify(b.setPoints), toSqlTime(b.start), toSqlTime(b.end), b.status, b.notes, b.displacedByDeviationId, b.labId, b.id, expectedVersion);
    return n === 1 ? this.getBooking(b.labId, b.id) : null;
  }

  async listEvidence(labId: LabId, instrumentId: string) {
    return (await q('SELECT * FROM evidence_events WHERE lab_id = ? AND instrument_id = ? ORDER BY measured_at, id', labId, instrumentId)).map(rowToEvidence);
  }
  async getEvidence(labId: LabId, id: string) { const r = await q('SELECT * FROM evidence_events WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? rowToEvidence(r[0]) : null; }
  async insertEvidence(events: EvidenceEvent[]) {
    await insertMany('evidence_events',
      ['lab_id', 'id', 'instrument_id', 'kind', 'check_code', 'measured_at', 'recorded_at', 'recorded_by_account_id', 'outcome', 'covers_json', 'results_json', 'certificate_ref', 'note', 'reference_ids_json'],
      events.map((e) => [e.labId, e.id, e.instrumentId, e.kind, e.checkCode ?? null, toSqlTime(e.measuredAt), toSqlTime(e.recordedAt), e.recordedByAccountId, e.outcome, JSON.stringify(e.covers), JSON.stringify(e.results), e.certificateRef ?? null, e.note ?? null, JSON.stringify(e.usedReferenceIds ?? [])]));
  }

  async completeEvidence(labId: LabId, id: string, e: EvidenceEvent) {
    const updated = await exec("UPDATE evidence_events SET recorded_at=?, recorded_by_account_id=?, outcome=?, covers_json=?, results_json=?, certificate_ref=?, note=?, reference_ids_json=? WHERE lab_id=? AND id=? AND kind='calibration' AND results_json='[]' AND covers_json='[]'",
      toSqlTime(e.recordedAt), e.recordedByAccountId, e.outcome, JSON.stringify(e.covers), JSON.stringify(e.results), e.certificateRef ?? null, e.note ?? null, JSON.stringify(e.usedReferenceIds ?? []), labId, id);
    return updated ? this.getEvidence(labId, id) : null;
  }
  async insertAssessment(a: StoredAssessment) {
    await exec('INSERT INTO assessments (lab_id, id, instrument_id, trigger_event_id, engine_version, input_hash, assessed_at, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      a.labId, a.id, a.instrumentId, a.triggerEventId, a.engineVersion, a.inputHash, toSqlTime((a as StoredAssessment & {computedAt?:string}).computedAt ?? a.assessedAt), JSON.stringify(a));
  }
  async getAssessment(labId: LabId, id: string) { const r = await q('SELECT result_json FROM assessments WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? json<StoredAssessment>(r[0].result_json) : null; }
  async latestAssessmentForTrigger(labId: LabId, triggerEventId: string) {
    const r = await q('SELECT result_json FROM assessments WHERE lab_id = ? AND trigger_event_id = ? ORDER BY assessed_at DESC LIMIT 1', labId, triggerEventId);
    return r[0] ? json<StoredAssessment>(r[0].result_json) : null;
  }

  async nextDeviationNumber(labId: LabId) {
    const r = await q('SELECT COUNT(*) AS n FROM deviations WHERE lab_id = ?', labId);
    return `DEV-${String(Number(r[0].n) + 1).padStart(3, '0')}`;
  }
  private async assemble(head: Row): Promise<Deviation> {
    const labId = head.lab_id as LabId;
    const id = String(head.id);
    const runs = (await q('SELECT * FROM deviation_runs WHERE lab_id = ? AND deviation_id = ? ORDER BY booking_id', labId, id)).map(rowToRun);
    const artifacts = await this.listArtifacts(labId, id);
    return {
      id, labId, number: String(head.number), instrumentId: String(head.instrument_id), triggerEventId: String(head.trigger_event_id), assessmentId: String(head.assessment_id),
      status: head.status as DeviationStatus, openedBy: (head.opened_by as string) ?? null, openedAt: t(head.opened_at), closedAt: fromSqlTime(head.closed_at),
      closedBy: (head.closed_by as string) ?? null, runs, artifacts, rowVersion: Number(head.row_version),
    };
  }
  async createDeviation(d: Deviation) {
    // INSERT IGNORE keeps the unique (lab, trigger) and (lab, number) keys as the arbiter.
    const n = await exec(`INSERT IGNORE INTO deviations (lab_id, id, number, instrument_id, trigger_event_id, assessment_id, status, opened_by, opened_at, closed_at, closed_by, row_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.labId, d.id, d.number, d.instrumentId, d.triggerEventId, d.assessmentId, d.status, d.openedBy, toSqlTime(d.openedAt), d.closedAt ? toSqlTime(d.closedAt) : null, d.closedBy, d.rowVersion);
    const existing = await q('SELECT * FROM deviations WHERE lab_id = ? AND trigger_event_id = ?', d.labId, d.triggerEventId);
    if (!existing[0]) throw new Error(`Deviation number ${d.number} is taken; retry with the next number`);
    if (n === 1) {
      await this.addDeviationRuns(d.labId, d.id, d.runs);
      await this.insertArtifacts(d.artifacts);
    }
    return { created: n === 1, deviation: await this.assemble(existing[0]) };
  }
  async getDeviation(labId: LabId, id: string) { const r = await q('SELECT * FROM deviations WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? this.assemble(r[0]) : null; }
  async getDeviationByNumber(labId: LabId, number: string) { const r = await q('SELECT * FROM deviations WHERE lab_id = ? AND number = ?', labId, number); return r[0] ? this.assemble(r[0]) : null; }
  async listDeviations(labId: LabId, status?: DeviationStatus) {
    const rows = status
      ? await q('SELECT * FROM deviations WHERE lab_id = ? AND status = ? ORDER BY opened_at DESC', labId, status)
      : await q('SELECT * FROM deviations WHERE lab_id = ? ORDER BY opened_at DESC', labId);
    return Promise.all(rows.map((r) => this.assemble(r)));
  }
  async updateDeviationStatus(labId: LabId, id: string, patch: { status: DeviationStatus; closedAt?: string | null; closedBy?: string | null }, expectedVersion: number) {
    const n = await exec(`UPDATE deviations SET status = ?, closed_at = COALESCE(?, closed_at), closed_by = COALESCE(?, closed_by), row_version = row_version + 1 WHERE lab_id = ? AND id = ? AND row_version = ?`,
      patch.status, patch.closedAt ? toSqlTime(patch.closedAt) : null, patch.closedBy ?? null, labId, id, expectedVersion);
    return n === 1 ? this.getDeviation(labId, id) : null;
  }
  async addDeviationRuns(labId: LabId, deviationId: string, runs: DeviationRun[]) {
    await insertMany('deviation_runs',
      ['lab_id', 'deviation_id', 'booking_id', 'verdict', 'reasons_json', 'owner_id', 'project_key', 'disposition', 'justification', 'decided_by', 'decided_at', 'row_version'],
      runs.map((r) => [labId, deviationId, r.bookingId, r.verdict, JSON.stringify(r.reasons), r.ownerId, r.projectKey, r.disposition, r.justification, r.decidedBy, r.decidedAt ? toSqlTime(r.decidedAt) : null, r.rowVersion]),
      'ON DUPLICATE KEY UPDATE booking_id = booking_id');
  }
  async updateDeviationRun(labId: LabId, deviationId: string, bookingId: string, patch: Pick<DeviationRun, 'disposition' | 'justification' | 'decidedBy' | 'decidedAt'>, expectedVersion: number) {
    const n = await exec('UPDATE deviation_runs SET disposition = ?, justification = ?, decided_by = ?, decided_at = ?, row_version = row_version + 1 WHERE lab_id = ? AND deviation_id = ? AND booking_id = ? AND row_version = ?',
      patch.disposition, patch.justification, patch.decidedBy, patch.decidedAt ? toSqlTime(patch.decidedAt) : null, labId, deviationId, bookingId, expectedVersion);
    if (n !== 1) return null;
    const r = await q('SELECT * FROM deviation_runs WHERE lab_id = ? AND deviation_id = ? AND booking_id = ?', labId, deviationId, bookingId);
    return r[0] ? rowToRun(r[0]) : null;
  }

  async insertArtifacts(artifacts: Artifact[]) {
    const base = Date.now() * 1000;
    await insertMany('artifacts', artifactColumns,
      artifacts.map((a, i) => [a.labId, a.id, base + i, a.deviationId, a.kind, a.opKey, a.ownerId, a.projectKey, a.status, a.leaseUntil ? toSqlTime(a.leaseUntil) : null, a.externalKey, a.externalId, a.url, a.errorCode, a.errorMessage, a.attempts, toSqlTime(a.updatedAt)]),
      'ON DUPLICATE KEY UPDATE op_key = op_key');
  }
  async listArtifacts(labId: LabId, deviationId: string) {
    return (await q('SELECT * FROM artifacts WHERE lab_id = ? AND deviation_id = ? ORDER BY seq', labId, deviationId)).map(rowToArtifact);
  }
  async getArtifact(labId: LabId, id: string) { const r = await q('SELECT * FROM artifacts WHERE lab_id = ? AND id = ?', labId, id); return r[0] ? rowToArtifact(r[0]) : null; }
  async claimNextArtifact(labId: LabId, deviationId: string, now: string, leaseUntil: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const c = await q(`SELECT id FROM artifacts WHERE lab_id = ? AND deviation_id = ? AND (status = 'pending' OR (status = 'working' AND lease_until < ?)) ORDER BY seq LIMIT 1`,
        labId, deviationId, toSqlTime(now));
      if (!c[0]) return null;
      const n = await exec(`UPDATE artifacts SET status = 'working', lease_until = ?, attempts = attempts + 1, updated_at = ? WHERE lab_id = ? AND id = ? AND (status = 'pending' OR (status = 'working' AND lease_until < ?))`,
        toSqlTime(leaseUntil), toSqlTime(now), labId, String(c[0].id), toSqlTime(now));
      if (n === 1) return this.getArtifact(labId, String(c[0].id));
    }
    return null;
  }
  async finishArtifact(labId: LabId, id: string, patch: ArtifactPatch, now: string) {
    await exec(`UPDATE artifacts SET status = ?, lease_until = NULL, external_key = COALESCE(?, external_key), external_id = COALESCE(?, external_id), url = COALESCE(?, url), error_code = ?, error_message = ?, updated_at = ? WHERE lab_id = ? AND id = ?`,
      patch.status, patch.externalKey ?? null, patch.externalId ?? null, patch.url ?? null, patch.errorCode ?? null, patch.errorMessage ?? null, toSqlTime(now), labId, id);
    return this.getArtifact(labId, id);
  }

  async insertReminderIfAbsent(r: Reminder) {
    const n = await exec('INSERT IGNORE INTO reminders (lab_id, instrument_id, due_kind, due_date, artifact_id) VALUES (?, ?, ?, ?, ?)', r.labId, r.instrumentId, r.dueKind, r.dueDate, r.artifactId);
    return n === 1;
  }
}
