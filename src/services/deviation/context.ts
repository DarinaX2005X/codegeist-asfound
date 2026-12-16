// Everything a deviation step reads, loaded once per call.
import { AppError } from '../../domain/result';
import type { Booking, Deviation, EvidenceEvent, Instrument, Lab, LabId, LabSettings, Method, Person, Project } from '../../domain/types';
import type { Store } from '../../store/store';
import type { Actor as ClientActor } from '../../adapters/atlassian/client';
import type { Assessment } from '../evidence/assess';

/** Who acts: the person who clicked (asUser) or the app (queue worker, Rovo background work). */
export interface Actor {
  as: ClientActor;
  accountId: string | null;
  /** Forge context of the call, for the macro id in the report (optional). */
  context?: Record<string, unknown>;
}

export interface DeviationContext {
  lab: Lab;
  settings: LabSettings;
  deviation: Deviation;
  assessment: Assessment;
  trigger: EvidenceEvent;
  instrument: Instrument;
  instruments: Map<string, Instrument>;
  people: Map<string, Person>;
  projects: Map<string, Project>;
  methods: Map<string, Method>;
  /** The failed instrument's evidence and bookings (history and upcoming), for the report. */
  evidence: EvidenceEvent[];
  bookings: Booking[];
}

const INTEGRATION: (keyof LabSettings)[] = ['jiraProjectId', 'jiraProjectKey', 'issueTypeId', 'serviceDeskId', 'serviceDeskProjectKey', 'requestTypeId', 'confluenceSpaceId', 'confluenceSpaceKey'];

/** The lab's settings; the sample lab uses the site's (main lab's) Jira, desk and space where it has none of its own. */
export async function effectiveSettings(store: Store, lab: Lab): Promise<LabSettings> {
  const s: LabSettings = { ...lab.settings };
  if (lab.id !== 'main') {
    const main = await store.getLab('main');
    if (main) for (const k of INTEGRATION) if (s[k] === undefined && main.settings[k] !== undefined) (s as unknown as Record<string, unknown>)[k] = main.settings[k];
  }
  return s;
}

export async function loadLab(store: Store, labId: LabId): Promise<Lab> {
  const lab = await store.getLab(labId);
  if (lab) return lab;
  if (labId === 'sample') throw new AppError('not_found', 'The sample lab is not loaded. Load it from the welcome page first.');
  // The main lab is created by the lab service on first open; a bare default keeps deviations working before that.
  return { id: 'main', name: 'My lab', timeZone: 'UTC', isSample: false, settings: { reminderLeadDays: 14 }, rowVersion: 0 };
}

export async function loadDeviationContext(store: Store, labId: LabId, deviationId: string): Promise<DeviationContext> {
  const deviation = await store.getDeviation(labId, deviationId);
  if (!deviation) throw new AppError('not_found', 'This deviation does not exist in this lab.', { field: 'deviationId' });
  const [lab, assessment, trigger, instruments, people, projects, methods, evidence, bookings] = await Promise.all([
    loadLab(store, labId),
    store.getAssessment(labId, deviation.assessmentId),
    store.getEvidence(labId, deviation.triggerEventId),
    store.listInstruments(labId),
    store.listPeople(labId),
    store.listProjects(labId),
    store.listMethods(labId),
    store.listEvidence(labId, deviation.instrumentId),
    store.bookingsInRange(labId, '1970-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z', [deviation.instrumentId]),
  ]);
  if (!assessment || !trigger) throw new AppError('internal', 'The assessment behind this deviation is missing.', { retryable: false });
  const insMap = new Map(instruments.map((i) => [i.id, i]));
  const instrument = insMap.get(deviation.instrumentId);
  if (!instrument) throw new AppError('not_found', `Instrument ${deviation.instrumentId} is no longer in this lab.`);
  return {
    lab, settings: await effectiveSettings(store, lab), deviation, assessment: { chain: null, computedAt: assessment.assessedAt, ...assessment } as Assessment, trigger, instrument,
    instruments: insMap,
    people: new Map(people.map((p) => [p.id, p])),
    projects: new Map(projects.map((p) => [p.key, p])),
    methods: new Map(methods.map((m) => [m.id, m])),
    evidence, bookings,
  };
}

export const personName = (ctx: Pick<DeviationContext, 'people'>, id: string | null | undefined) => (id ? ctx.people.get(id)?.name ?? id : 'unknown');
export const methodName = (ctx: Pick<DeviationContext, 'methods'>, id: string | null) => (id ? `${id} ${ctx.methods.get(id)?.name ? `(${ctx.methods.get(id)!.name})` : ''}`.trim() : 'no method recorded');
