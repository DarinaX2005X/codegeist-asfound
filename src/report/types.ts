// What the report builder needs. The deviation service (02.1) assembles `ReportLab` from the store once per build; every
// field except the identity of the lab and the instrument is optional, and the report degrades honestly (ids instead of
// names, "not recorded" instead of invented text).
import type { Booking, EvidenceEvent, InstrumentParameter, MethodRequirement } from '../domain/impact';
import type { ChainResult } from '../domain/chain';
import type { Artifact, Deviation, ImpactAssessment } from '../domain/types';

export interface ReportInstrument {
  id: string;
  name: string;
  model?: string;
  serial?: string;
  location?: string;
  parameters: InstrumentParameter[];
  /** Intermediate checks, so the report can say "weekly oven check (OVEN-WK)". */
  checks?: { code: string; name: string }[];
}

export interface ReportPerson {
  id: string;
  name: string;
  accountId?: string | null;
}

export interface ReportMethod {
  id: string;
  name: string;
  requirements: MethodRequirement[];
}

/** The Forge macro that shows the deviation's live status inside the page. Left out when not known. */
export interface ReportMacroRef {
  /** Extension id of the static macro: `<appId>/<environmentId>/static/benchtrace-deviation-status`. */
  extensionId: string;
}

export interface ReportLab {
  id: string;
  name: string;
  timeZone: string;            // IANA, e.g. America/New_York
  isSample: boolean;
  instrument: ReportInstrument;
  people?: ReportPerson[];
  methods?: ReportMethod[];
  /** The instrument's evidence, including the triggering event (looked up by assessment.triggerEventId). */
  evidence?: (EvidenceEvent & { certificateRef?: string; note?: string })[];
  /** The instrument's bookings; used for the upcoming bookings the lock displaced. */
  bookings?: Booking[];
  /** Jira account id -> display name, for "decided by" and "closed by". */
  accounts?: Record<string, string>;
  /** Build time (ISO). Only used where a closing time is missing. */
  now?: string;
  macro?: ReportMacroRef;
}

export interface ReportAttachment {
  filename: string;
  contentType: 'image/svg+xml';
  data: string;
}

export interface ReportOutput {
  /** Page title, unique per deviation. */
  title: string;
  /** Storage format body, with the evidence trace(s) embedded as attachments. */
  storage: string;
  /** The same body without the images: use it when an attachment upload fails; nothing else is lost. */
  storageWithoutTrace: string;
  /** SVG files to attach to the page (names match the ri:attachment references in `storage`). */
  attachments: ReportAttachment[];
  /** Confluence page properties to set on the page (full-width layout, so the run tables have room). */
  pageProperties: Record<string, string>;
}

export type ReportDeviation = Pick<Deviation, 'number' | 'instrumentId' | 'status' | 'openedBy' | 'openedAt' | 'closedAt' | 'closedBy' | 'runs'> & Partial<Pick<Deviation, 'id'>>;
/** The stored assessment; `chain` is present when the failed item is a reference (levels: standard, instrument, runs). */
export type ReportAssessment = ImpactAssessment & { chain?: ChainResult | null };
export type ReportArtifact = Pick<Artifact, 'kind' | 'status' | 'externalKey' | 'url' | 'ownerId' | 'projectKey' | 'errorMessage'>;
