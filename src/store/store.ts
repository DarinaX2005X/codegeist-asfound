// The Store interface: every service reads and writes through it. Two implementations with the same behaviour:
// SqlStore (Forge SQL, production) and MemoryStore (tests, judge path). Contract tests in tests/store/ run against MemoryStore;
// the SQL statements were proven on the demo site by the probe (PLAN, probe 4).
// Rules: every call is scoped by labId; updates take an expected rowVersion and return null when it did not match (stale).
import type {
  Artifact,
  ArtifactStatus,
  Booking,
  Deviation,
  DeviationRun,
  DeviationStatus,
  EvidenceEvent,
  Instrument,
  InstrumentStatus,
  Lab,
  LabId,
  LabSettings,
  Method,
  Person,
  Project,
  Reminder,
  StoredAssessment,
} from '../domain/types';

export type BookingRefusal =
  | { code: 'not_found' }
  | { code: 'locked'; lockReason: string | null; deviationId: string | null }
  | { code: 'out_of_service' | 'retired' }
  | { code: 'overdue'; calibrationDue: string }
  | { code: 'overlap'; conflict: Booking };

export interface CreateBookingResult {
  created: boolean;
  booking?: Booking;
  refusal?: BookingRefusal;
}

export interface InstrumentStatusPatch {
  status: InstrumentStatus;
  lockReason: string | null;
  lockedByDeviationId: string | null;
}

export interface ArtifactPatch {
  status: ArtifactStatus;
  externalKey?: string | null;
  externalId?: string | null;
  url?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface Store {
  ensureSchema(): Promise<void>;

  getLab(labId: LabId): Promise<Lab | null>;
  upsertLab(lab: Lab): Promise<void>;
  updateLabSettings(labId: LabId, settings: LabSettings, expectedVersion: number): Promise<Lab | null>;
  /** Deletes every row of the lab in every table. Returns rows deleted per table. */
  deleteLab(labId: LabId): Promise<Record<string, number>>;

  listPeople(labId: LabId): Promise<Person[]>;
  insertPeople(people: Person[]): Promise<void>;
  listProjects(labId: LabId): Promise<Project[]>;
  insertProjects(projects: Project[]): Promise<void>;

  listInstruments(labId: LabId): Promise<Instrument[]>;
  getInstrument(labId: LabId, id: string): Promise<Instrument | null>;
  insertInstruments(instruments: Instrument[]): Promise<void>;
  updateInstrumentStatus(labId: LabId, id: string, patch: InstrumentStatusPatch, expectedVersion: number): Promise<Instrument | null>;
  updateInstrumentDue(labId: LabId, id: string, calibrationDue: string, expectedVersion: number): Promise<Instrument | null>;

  listMethods(labId: LabId): Promise<Method[]>;
  insertMethods(methods: Method[]): Promise<void>;

  getBooking(labId: LabId, id: string): Promise<Booking | null>;
  /** Runs of one instrument overlapping [from, to] (from null = open-ended back), cancelled/no-show excluded, ordered by start, id. */
  bookingsInWindow(labId: LabId, instrumentId: string, from: string | null, to: string): Promise<Booking[]>;
  /** Every booking (any status) overlapping [from, to], optionally for some instruments: calendar and upcoming lists. */
  bookingsInRange(labId: LabId, from: string, to: string, instrumentIds?: string[]): Promise<Booking[]>;
  insertBookings(bookings: Booking[]): Promise<void>;
  /** One statement: inserts only when the instrument is in service, calibration due on or after `dueOnOrAfter` and nothing overlaps. */
  createBookingIfFree(booking: Booking, dueOnOrAfter: string): Promise<CreateBookingResult>;
  updateBooking(booking: Booking, expectedVersion: number): Promise<Booking | null>;

  listEvidence(labId: LabId, instrumentId: string): Promise<EvidenceEvent[]>;
  getEvidence(labId: LabId, id: string): Promise<EvidenceEvent | null>;
  insertEvidence(events: EvidenceEvent[]): Promise<void>;

  insertAssessment(a: StoredAssessment): Promise<void>;
  getAssessment(labId: LabId, id: string): Promise<StoredAssessment | null>;
  latestAssessmentForTrigger(labId: LabId, triggerEventId: string): Promise<StoredAssessment | null>;

  nextDeviationNumber(labId: LabId): Promise<string>;
  /** Unique per (lab, trigger event): returns the existing deviation with created false when one exists. */
  createDeviation(d: Deviation): Promise<{ created: boolean; deviation: Deviation }>;
  getDeviation(labId: LabId, id: string): Promise<Deviation | null>;
  getDeviationByNumber(labId: LabId, number: string): Promise<Deviation | null>;
  listDeviations(labId: LabId, status?: DeviationStatus): Promise<Deviation[]>;
  updateDeviationStatus(labId: LabId, id: string, patch: { status: DeviationStatus; closedAt?: string | null; closedBy?: string | null }, expectedVersion: number): Promise<Deviation | null>;
  addDeviationRuns(labId: LabId, deviationId: string, runs: DeviationRun[]): Promise<void>;
  updateDeviationRun(labId: LabId, deviationId: string, bookingId: string, patch: Pick<DeviationRun, 'disposition' | 'justification' | 'decidedBy' | 'decidedAt'>, expectedVersion: number): Promise<DeviationRun | null>;

  /** Inserts artifacts; an existing opKey is kept as is (idempotent). */
  insertArtifacts(artifacts: Artifact[]): Promise<void>;
  listArtifacts(labId: LabId, deviationId: string): Promise<Artifact[]>;
  getArtifact(labId: LabId, id: string): Promise<Artifact | null>;
  /** Claims the next pending (or lease-expired working) artifact of a deviation, in insertion order. */
  claimNextArtifact(labId: LabId, deviationId: string, now: string, leaseUntil: string): Promise<Artifact | null>;
  finishArtifact(labId: LabId, id: string, patch: ArtifactPatch, now: string): Promise<Artifact | null>;

  /** True when inserted, false when the reminder already existed (the daily sweep may run twice). */
  insertReminderIfAbsent(r: Reminder): Promise<boolean>;
}
