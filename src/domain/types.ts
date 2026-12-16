// Shared domain types (PLAN.md, Shared contracts). The engine's own types live in ./impact and are re-exported here.
import type {
  Booking as EngineBooking,
  Coverage,
  EvidenceEvent as EngineEvidence,
  ImpactAssessment,
  Instrument as EngineInstrument,
  InstrumentParameter,
  Method as EngineMethod,
  Reason,
  Verdict,
} from './impact';

export type {
  BookingStatus,
  Coverage,
  ImpactAssessment,
  ImpactInput,
  InstrumentParameter,
  MethodRequirement,
  ParameterFailure,
  PointResult,
  PointWindow,
  Reason,
  ReasonCode,
  RunVerdict,
  Verdict,
} from './impact';

export type LabId = 'main' | 'sample';

export interface LabSettings {
  jiraProjectId?: string;
  jiraProjectKey?: string;
  issueTypeId?: string;
  serviceDeskId?: string;
  serviceDeskProjectKey?: string;
  requestTypeId?: string;
  confluenceSpaceId?: string;
  confluenceSpaceKey?: string;
  reminderEnabled?: boolean; // opt-in for main lab only
  reminderLeadDays: number;   // default 14
  auditParentPageId?: string;
}

export interface Lab {
  id: LabId;
  name: string;
  timeZone: string;          // IANA
  isSample: boolean;
  settings: LabSettings;
  rowVersion: number;
}

export type PersonRole = 'manager' | 'qa' | 'analyst';

export interface Person {
  id: string;
  labId: LabId;
  name: string;
  role: PersonRole;
  accountId: string | null;  // Jira user; null for sample people
  isSample: boolean;
}

export interface Project {
  key: string;               // 'STAB'
  labId: LabId;
  name: string;
  jiraProjectKey: string | null;
}

export type InstrumentKind = 'hplc' | 'balance' | 'pipette' | 'incubator' | 'plate_reader' | 'qpcr' | 'ph_meter' | 'centrifuge' | 'other';
export type InstrumentStatus = 'in_service' | 'locked' | 'out_of_service' | 'retired';
export type CheckFrequency = 'run' | 'daily' | 'weekly' | 'monthly' | 'quarterly';

export interface CheckDefinition {
  code: string;              // 'OVEN-WK'
  name: string;
  covers: Coverage[];
  frequency: CheckFrequency;
}

export interface Instrument extends EngineInstrument {
  labId: LabId;
  model: string;
  serial: string;
  location: string;
  kind: InstrumentKind;
  status: InstrumentStatus;
  lockReason: string | null;
  lockedByDeviationId: string | null;
  calibrationIntervalDays: number;
  calibrationDue: string;    // YYYY-MM-DD in the lab time zone
  maintenanceDue: string | null;
  assetsObjectKey: string | null;
  parameters: InstrumentParameter[];
  checks: CheckDefinition[];
  rowVersion: number;
}

export interface Method extends EngineMethod {
  labId: LabId;
  rowVersion: number;
}

export type BookingSource = 'calendar' | 'csv' | 'rovo' | 'sample';

export interface Booking extends EngineBooking {
  labId: LabId;
  notes: string;
  displacedByDeviationId: string | null;
  createdByAccountId: string | null;
  rowVersion: number;
}

export interface EvidenceEvent extends EngineEvidence {
  usedReferenceIds?: string[];
  labId: LabId;
  recordedAt: string;
  recordedByAccountId: string | null;
  certificateRef?: string;
  note?: string;
}

export interface StoredAssessment extends ImpactAssessment {
  id: string;
  labId: LabId;
}

export type DeviationStatus = 'opening' | 'open' | 'closed';
export type Disposition = 'retest' | 'accept' | 'discard';

export interface DeviationRun {
  bookingId: string;
  verdict: Verdict;
  reasons: Reason[];
  ownerId: string;
  projectKey: string;
  disposition: Disposition | null;
  justification: string;
  decidedBy: string | null;  // accountId
  decidedAt: string | null;
  rowVersion: number;
}

export type ArtifactKind = 'owner_issue' | 'jsm_request' | 'confluence_report' | 'audit_page' | 'reminder';
export type ArtifactStatus = 'pending' | 'working' | 'created' | 'failed';

export interface Artifact {
  id: string;
  labId: LabId;
  deviationId: string | null;
  kind: ArtifactKind;
  opKey: string;             // unique: `${deviationId}:${kind}:${ownerId}:${projectKey}`
  ownerId: string | null;
  projectKey: string | null;
  status: ArtifactStatus;
  leaseUntil: string | null;
  externalKey: string | null;
  externalId: string | null;
  url: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  updatedAt: string;
}

export interface Deviation {
  id: string;
  labId: LabId;
  number: string;            // 'DEV-002'
  instrumentId: string;
  triggerEventId: string;
  assessmentId: string;
  status: DeviationStatus;
  openedBy: string | null;
  openedAt: string;
  closedAt: string | null;
  closedBy: string | null;
  runs: DeviationRun[];
  artifacts: Artifact[];
  rowVersion: number;
}

export type DueKind = 'calibration' | 'maintenance';

export interface Reminder {
  labId: LabId;
  instrumentId: string;
  dueKind: DueKind;
  dueDate: string;           // YYYY-MM-DD
  artifactId: string | null;
}

/** Properties written on Atlassian objects (PLAN: Atlassian side markers). */
export interface BenchtraceIssueProperty {
  v: 1;
  labId: LabId;
  deviationId: string;
  opKey: string;
  kind: ArtifactKind;
  ownerId?: string;
  projectKey?: string;
}

export type Health = 'locked' | 'out_of_service' | 'overdue' | 'due_soon' | 'pending_result' | 'ok';
