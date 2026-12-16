// What the impact screens get from the resolvers (PLAN: UI <-> backend, plus impact.get / impact.recompute agreed
// with deviation-core). Domain records come from @domain; only the envelopes are described here.
import type {
  Booking, CheckDefinition, EvidenceEvent, Health, ImpactAssessment, ImpactInput, Instrument, Method, Person, StoredAssessment,
} from '@domain/types';
import type { ChainResult } from '@domain/chain';

export interface GoodPoint { point: number | null; evidenceId: string | null; kind?: 'calibration' | 'check' | null; checkCode?: string | null; measuredAt?: string }
export interface LastGood { parameterKey: string; label: string; evidenceId: string | null; measuredAt: string | null; points: GoodPoint[] }

export interface DeviationSummary {
  id: string; number: string; status: 'opening' | 'open' | 'closed'; instrumentId: string; openedAt: string; closedAt: string | null;
  affected: number; cleared: number; decided: number;
}

export interface DetailInstrument extends Instrument {
  health: Health;
  daysToDue: number;
  lastGoodEvidence: LastGood[];
  openDeviation: DeviationSummary | null;
  maintenance: { due: string; daysToDue: number; state: 'overdue' | 'due_soon' | 'ok' } | null;
  pendingVisit: { evidenceId: string; measuredAt: string } | null;
}

export type PersonRef = Pick<Person, 'id' | 'name' | 'role'>;
export interface ProjectRef { key: string; name: string }
export interface MethodRef { id: string; name: string }

/** `instrument.get { labId, id }` */
export interface InstrumentDetail {
  instrument: DetailInstrument;
  evidence: EvidenceEvent[];          // newest first
  bookings: Booking[];                // 30 days back, 60 ahead
  people: PersonRef[];
  projects?: ProjectRef[];
  methods?: MethodRef[];
  deviations: DeviationSummary[];
  timeZone: string;
  today: string;
}

/** `impact.inputs { labId, instrumentId, measuredAt }` */
export type ImpactInputs = Omit<ImpactInput, 'trigger'> & {references?:Pick<import('@domain/chain').ChainInput,'instruments'|'evidence'|'bookings'>};

export type Assessment = StoredAssessment & { computedAt?: string; chain?: ChainResult | null };

/** `evidence.record` */
export interface RecordResult { event: EvidenceEvent; assessment: Assessment | null; message?: string; duplicate?: boolean }

/** `impact.get { labId, eventId }` and `impact.recompute` */
export interface ImpactView {
  event: EvidenceEvent;
  instrument: Instrument & { checks?: CheckDefinition[]; model?: string; location?: string; status?: string };
  assessment: Assessment | null;
  stale: boolean;
  deviation: { id: string; number: string; status: string } | null;
  people: PersonRef[];
  projects: ProjectRef[];
  methods: (Method | MethodRef)[];
  bookings: Booking[];
  evidence: EvidenceEvent[];
  timeZone?: string;
}

export type { ImpactAssessment, Booking, EvidenceEvent, Method, CheckDefinition };

/** The certificate values a pending visit may carry in its note (sample lab): `{"certificate":[PointResult…]}`. */
export function certificateFromNote(note: string | undefined | null): { parameterKey: string; point: number | null; asFoundError: number | null; asLeftError?: number | null }[] | null {
  if (!note) return null;
  try {
    const v = JSON.parse(note) as { certificate?: unknown };
    return Array.isArray(v.certificate) ? (v.certificate as never) : null;
  } catch {
    return null;
  }
}
