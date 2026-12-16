// Sample lab: Northgate Biologics (SAMPLE-LAB.md). lab-core calls loadSampleLab / resetSampleLab; everything is stored under lab_id 'sample'.
import type { Store } from '../store';
import { buildSampleLab, type SampleLabData } from './generate';
import { SAMPLE_LAB_ID, type SampleScenario } from './catalog';

export { buildSampleLab, type SampleLabData, type ChainEvidenceMeta } from './generate';
export { SAMPLE_LAB_ID, type SampleScenario } from './catalog';
export { LabClock, LAB_TIME_ZONE } from './time';

export interface LoadOptions {
  /** 'default' seeds the HPLC-3 case with S2 and S3; 'chain' swaps S2/S3 for the reference chain S5 (they cannot both be active). */
  scenario?: SampleScenario;
}

export interface SampleCounts {
  people: number; projects: number; instruments: number; methods: number; bookings: number; evidence: number; assessments: number; deviations: number;
}

async function inChunks<T>(rows: T[], size: number, write: (chunk: T[]) => Promise<void>) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

/** Replaces the sample lab with a fresh one relative to `now` (the load day in the lab's time zone). The main lab is never touched. */
export async function loadSampleLabWithData(store: Store, now: Date | string | number, options: LoadOptions = {}): Promise<{ counts: SampleCounts; data: SampleLabData }> {
  await store.ensureSchema();
  const data = buildSampleLab(now, options.scenario ?? 'default');
  await store.deleteLab(SAMPLE_LAB_ID);
  await store.upsertLab(data.lab);
  await store.insertPeople(data.people);
  await store.insertProjects(data.projects);
  await inChunks(data.instruments, 5, (c) => store.insertInstruments(c));
  await store.insertMethods(data.methods);
  await inChunks(data.bookings, 100, (c) => store.insertBookings(c));
  await inChunks(data.evidence, 100, (c) => store.insertEvidence(c));
  for (const a of data.assessments) await store.insertAssessment(a);
  for (const d of data.deviations) await store.createDeviation(d);
  const counts: SampleCounts = {
    people: data.people.length, projects: data.projects.length, instruments: data.instruments.length, methods: data.methods.length,
    bookings: data.bookings.length, evidence: data.evidence.length, assessments: data.assessments.length, deviations: data.deviations.length,
  };
  return { counts, data };
}

/** The contract lab-core calls: returns the row counts. */
export async function loadSampleLab(store: Store, now: Date | string | number, options: LoadOptions = {}): Promise<Record<string, number>> {
  return { ...(await loadSampleLabWithData(store, now, options)).counts };
}

/** Deletes every row with lab_id 'sample' (idempotent). */
export async function resetSampleLab(store: Store): Promise<Record<string, number>> {
  await store.ensureSchema();
  return store.deleteLab(SAMPLE_LAB_ID);
}
