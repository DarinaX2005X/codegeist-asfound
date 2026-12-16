// In-memory Store with the same semantics as SqlStore (copies in and out, versions, uniqueness, leases).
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
import type { ArtifactPatch, CreateBookingResult, InstrumentStatusPatch, Store } from './store';

const clone = <T>(v: T): T => structuredClone(v);
const ms = (iso: string) => Date.parse(iso);
const byStart = (a: Booking, b: Booking) => ms(a.start) - ms(b.start) || (a.id < b.id ? -1 : 1);

export class MemoryStore implements Store {
  private labs = new Map<LabId, Lab>();
  private people: Person[] = [];
  private projects: Project[] = [];
  private instruments: Instrument[] = [];
  private methods: Method[] = [];
  private bookings: Booking[] = [];
  private evidence: EvidenceEvent[] = [];
  private assessments: StoredAssessment[] = [];
  private deviations: Omit<Deviation, 'runs' | 'artifacts'>[] = [];
  private runs: (DeviationRun & { labId: LabId; deviationId: string })[] = [];
  private artifacts: (Artifact & { seq: number })[] = [];
  private reminders: Reminder[] = [];
  private seq = 0;

  async ensureSchema() {}

  async getLab(labId: LabId) { return this.labs.has(labId) ? clone(this.labs.get(labId)!) : null; }
  async upsertLab(lab: Lab) { this.labs.set(lab.id, clone(lab)); }
  async updateLabSettings(labId: LabId, settings: LabSettings, expectedVersion: number) {
    const lab = this.labs.get(labId);
    if (!lab || lab.rowVersion !== expectedVersion) return null;
    lab.settings = clone(settings);
    lab.rowVersion++;
    return clone(lab);
  }
  async deleteLab(labId: LabId) {
    const counts: Record<string, number> = {};
    const drop = <T extends { labId: LabId }>(name: string, rows: T[]) => {
      const keep = rows.filter((r) => r.labId !== labId);
      counts[name] = rows.length - keep.length;
      return keep;
    };
    this.people = drop('people', this.people);
    this.projects = drop('projects', this.projects);
    this.instruments = drop('instruments', this.instruments);
    this.methods = drop('methods', this.methods);
    this.bookings = drop('bookings', this.bookings);
    this.evidence = drop('evidence_events', this.evidence);
    this.assessments = drop('assessments', this.assessments);
    this.deviations = drop('deviations', this.deviations);
    this.runs = drop('deviation_runs', this.runs);
    this.artifacts = drop('artifacts', this.artifacts);
    this.reminders = drop('reminders', this.reminders);
    counts.labs = this.labs.delete(labId) ? 1 : 0;
    return counts;
  }

  async listPeople(labId: LabId) { return clone(this.people.filter((p) => p.labId === labId)); }
  async insertPeople(people: Person[]) { this.people.push(...clone(people)); }
  async listProjects(labId: LabId) { return clone(this.projects.filter((p) => p.labId === labId)); }
  async insertProjects(projects: Project[]) { this.projects.push(...clone(projects)); }

  async listInstruments(labId: LabId) { return clone(this.instruments.filter((i) => i.labId === labId).sort((a, b) => (a.id < b.id ? -1 : 1))); }
  async getInstrument(labId: LabId, id: string) { const i = this.instruments.find((x) => x.labId === labId && x.id === id); return i ? clone(i) : null; }
  async insertInstruments(instruments: Instrument[]) {
    for (const i of instruments) if (this.instruments.some((x) => x.labId === i.labId && x.id === i.id)) throw new Error(`Duplicate instrument ${i.id}`);
    this.instruments.push(...clone(instruments));
  }
  async updateInstrumentStatus(labId: LabId, id: string, patch: InstrumentStatusPatch, expectedVersion: number) {
    const i = this.instruments.find((x) => x.labId === labId && x.id === id);
    if (!i || i.rowVersion !== expectedVersion) return null;
    Object.assign(i, patch);
    i.rowVersion++;
    return clone(i);
  }
  async updateInstrumentDue(labId: LabId, id: string, calibrationDue: string, expectedVersion: number) {
    const i = this.instruments.find((x) => x.labId === labId && x.id === id);
    if (!i || i.rowVersion !== expectedVersion) return null;
    i.calibrationDue = calibrationDue;
    i.rowVersion++;
    return clone(i);
  }

  async listMethods(labId: LabId) { return clone(this.methods.filter((m) => m.labId === labId)); }
  async insertMethods(methods: Method[]) { this.methods.push(...clone(methods)); }

  async getBooking(labId: LabId, id: string) { const b = this.bookings.find((x) => x.labId === labId && x.id === id); return b ? clone(b) : null; }
  async bookingsInWindow(labId: LabId, instrumentId: string, from: string | null, to: string) {
    return clone(this.bookings
      .filter((b) => b.labId === labId && b.instrumentId === instrumentId && b.status !== 'cancelled' && b.status !== 'no_show'
        && (from === null || ms(b.end) >= ms(from)) && ms(b.start) <= ms(to))
      .sort(byStart));
  }
  async bookingsInRange(labId: LabId, from: string, to: string, instrumentIds?: string[]) {
    return clone(this.bookings
      .filter((b) => b.labId === labId && (!instrumentIds || instrumentIds.includes(b.instrumentId)) && ms(b.end) >= ms(from) && ms(b.start) <= ms(to))
      .sort(byStart));
  }
  async insertBookings(bookings: Booking[]) { this.bookings.push(...clone(bookings)); }
  async createBookingIfFree(booking: Booking, dueOnOrAfter: string): Promise<CreateBookingResult> {
    const i = this.instruments.find((x) => x.labId === booking.labId && x.id === booking.instrumentId);
    if (!i) return { created: false, refusal: { code: 'not_found' } };
    if (i.status === 'locked') return { created: false, refusal: { code: 'locked', lockReason: i.lockReason, deviationId: i.lockedByDeviationId } };
    if (i.status === 'out_of_service' || i.status === 'retired') return { created: false, refusal: { code: i.status } };
    if (i.calibrationDue < dueOnOrAfter) return { created: false, refusal: { code: 'overdue', calibrationDue: i.calibrationDue } };
    const conflict = this.bookings.find((b) => b.labId === booking.labId && b.instrumentId === booking.instrumentId
      && (b.status === 'booked' || b.status === 'completed') && ms(b.start) < ms(booking.end) && ms(b.end) > ms(booking.start));
    if (conflict) return { created: false, refusal: { code: 'overlap', conflict: clone(conflict) } };
    this.bookings.push(clone(booking));
    return { created: true, booking: clone(booking) };
  }
  async updateBooking(booking: Booking, expectedVersion: number) {
    const idx = this.bookings.findIndex((x) => x.labId === booking.labId && x.id === booking.id);
    if (idx < 0 || this.bookings[idx].rowVersion !== expectedVersion) return null;
    this.bookings[idx] = { ...clone(booking), rowVersion: expectedVersion + 1 };
    return clone(this.bookings[idx]);
  }

  async listEvidence(labId: LabId, instrumentId: string) {
    return clone(this.evidence.filter((e) => e.labId === labId && e.instrumentId === instrumentId).sort((a, b) => ms(a.measuredAt) - ms(b.measuredAt)));
  }
  async getEvidence(labId: LabId, id: string) { const e = this.evidence.find((x) => x.labId === labId && x.id === id); return e ? clone(e) : null; }
  async insertEvidence(events: EvidenceEvent[]) {
    if (events.some(e=>this.evidence.some(x=>x.labId===e.labId && x.id===e.id))) throw new Error('Duplicate evidence id');
    this.evidence.push(...clone(events));
  }
  async completeEvidence(labId: LabId, id: string, e: EvidenceEvent) {
    const visit = this.evidence.find(x=>x.labId===labId && x.id===id);
    if (!visit || visit.kind!=='calibration' || visit.results.length || visit.covers.length) return null;
    Object.assign(visit, clone(e), {note: e.note, certificateRef: e.certificateRef});
    return clone(visit);
  }

  async insertAssessment(a: StoredAssessment) { if(this.assessments.some(x=>x.id===a.id && x.labId===a.labId)) throw new Error('Duplicate assessment id'); this.assessments.push(clone(a)); }
  async getAssessment(labId: LabId, id: string) { const a = this.assessments.find((x) => x.labId === labId && x.id === id); return a ? clone(a) : null; }
  async latestAssessmentForTrigger(labId: LabId, triggerEventId: string) {
    const list = this.assessments.filter((x) => x.labId === labId && x.triggerEventId === triggerEventId);
    return list.length ? clone(list[list.length - 1]) : null;
  }

  async nextDeviationNumber(labId: LabId) {
    const n = this.deviations.filter((d) => d.labId === labId).length + 1;
    return `DEV-${String(n).padStart(3, '0')}`;
  }
  private assemble(d: Omit<Deviation, 'runs' | 'artifacts'>): Deviation {
    const runs = this.runs.filter((r) => r.labId === d.labId && r.deviationId === d.id).map(({ labId: _l, deviationId: _d, ...r }) => r);
    const artifacts = this.artifacts.filter((a) => a.labId === d.labId && a.deviationId === d.id).sort((a, b) => a.seq - b.seq).map(({ seq: _s, ...a }) => a);
    return clone({ ...d, runs, artifacts });
  }
  async createDeviation(d: Deviation) {
    const existing = this.deviations.find((x) => x.labId === d.labId && x.triggerEventId === d.triggerEventId);
    if (existing) return { created: false, deviation: this.assemble(existing) };
    if (this.deviations.some((x) => x.labId === d.labId && x.number === d.number)) throw new Error(`Duplicate deviation number ${d.number}`);
    const { runs, artifacts, ...head } = clone(d);
    this.deviations.push(head);
    this.runs.push(...runs.map((r) => ({ ...r, labId: d.labId, deviationId: d.id })));
    await this.insertArtifacts(artifacts);
    return { created: true, deviation: this.assemble(head) };
  }
  async getDeviation(labId: LabId, id: string) { const d = this.deviations.find((x) => x.labId === labId && x.id === id); return d ? this.assemble(d) : null; }
  async getDeviationByNumber(labId: LabId, number: string) { const d = this.deviations.find((x) => x.labId === labId && x.number === number); return d ? this.assemble(d) : null; }
  async listDeviations(labId: LabId, status?: DeviationStatus) {
    return this.deviations.filter((d) => d.labId === labId && (!status || d.status === status)).sort((a, b) => ms(b.openedAt) - ms(a.openedAt)).map((d) => this.assemble(d));
  }
  async updateDeviationStatus(labId: LabId, id: string, patch: { status: DeviationStatus; closedAt?: string | null; closedBy?: string | null }, expectedVersion: number) {
    const d = this.deviations.find((x) => x.labId === labId && x.id === id);
    if (!d || d.rowVersion !== expectedVersion) return null;
    d.status = patch.status;
    if (patch.closedAt !== undefined) d.closedAt = patch.closedAt;
    if (patch.closedBy !== undefined) d.closedBy = patch.closedBy;
    d.rowVersion++;
    return this.assemble(d);
  }
  async addDeviationRuns(labId: LabId, deviationId: string, runs: DeviationRun[]) {
    for (const r of runs) {
      if (this.runs.some((x) => x.labId === labId && x.deviationId === deviationId && x.bookingId === r.bookingId)) continue;
      this.runs.push({ ...clone(r), labId, deviationId });
    }
  }
  async updateDeviationRun(labId: LabId, deviationId: string, bookingId: string, patch: Pick<DeviationRun, 'disposition' | 'justification' | 'decidedBy' | 'decidedAt'>, expectedVersion: number) {
    const r = this.runs.find((x) => x.labId === labId && x.deviationId === deviationId && x.bookingId === bookingId);
    if (!r || r.rowVersion !== expectedVersion) return null;
    Object.assign(r, clone(patch));
    r.rowVersion++;
    const { labId: _l, deviationId: _d, ...out } = r;
    return clone(out);
  }

  async insertArtifacts(artifacts: Artifact[]) {
    for (const a of artifacts) {
      if (this.artifacts.some((x) => x.opKey === a.opKey)) continue;
      this.artifacts.push({ ...clone(a), seq: ++this.seq });
    }
  }
  async listArtifacts(labId: LabId, deviationId: string) {
    return clone(this.artifacts.filter((a) => a.labId === labId && a.deviationId === deviationId).sort((a, b) => a.seq - b.seq).map(({ seq: _s, ...a }) => a));
  }
  async getArtifact(labId: LabId, id: string) {
    const a = this.artifacts.find((x) => x.labId === labId && x.id === id);
    if (!a) return null;
    const { seq: _s, ...out } = a;
    return clone(out);
  }
  async claimNextArtifact(labId: LabId, deviationId: string, now: string, leaseUntil: string) {
    const a = this.artifacts
      .filter((x) => x.labId === labId && x.deviationId === deviationId
        && (x.status === 'pending' || (x.status === 'working' && x.leaseUntil !== null && ms(x.leaseUntil) < ms(now))))
      .sort((x, y) => x.seq - y.seq)[0];
    if (!a) return null;
    a.status = 'working';
    a.leaseUntil = leaseUntil;
    a.attempts++;
    a.updatedAt = now;
    const { seq: _s, ...out } = a;
    return clone(out);
  }
  async finishArtifact(labId: LabId, id: string, patch: ArtifactPatch, now: string) {
    const a = this.artifacts.find((x) => x.labId === labId && x.id === id);
    if (!a) return null;
    Object.assign(a, clone(patch));
    a.leaseUntil = null;
    a.updatedAt = now;
    const { seq: _s, ...out } = a;
    return clone(out);
  }

  async insertReminderIfAbsent(r: Reminder) {
    if (this.reminders.some((x) => x.labId === r.labId && x.instrumentId === r.instrumentId && x.dueKind === r.dueKind && x.dueDate === r.dueDate)) return false;
    this.reminders.push(clone(r));
    return true;
  }
}
