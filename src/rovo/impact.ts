import { AppError } from '../domain/result';
import { failingPoints, type RunVerdict } from '../domain/impact';
import type { Deviation, EvidenceEvent, Instrument } from '../domain/types';
import { computeAssessment, staleness, type Assessment } from '../services/evidence/assess';
import { deviationForTrigger } from '../services/evidence/record';
import { allRuns, openDeviation as open } from '../services/deviation/open';
import { failureHeadline } from '../services/deviation/text';
import { advance } from '../services/deviation/advance';
import { dispose } from '../services/deviation/decide';
import { action, instrumentOf, number, parameterOf, text, type Payload, type Session } from './context';

async function deviation(s: Session, key: unknown) {
  const dev = await s.store.getDeviationByNumber(s.lab.id, text(key, 'deviation').toUpperCase());
  if (!dev) throw new AppError('not_found', 'No such deviation in this lab. Check its number in Asfound.');
  return dev;
}

async function latestFailure(s: Session, ins: Instrument) {
  const trigger = (await s.store.listEvidence(s.lab.id, ins.id)).filter(e => e.outcome === 'fail')
    .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
  if (!trigger) throw new AppError('not_found', `No failure recorded for ${ins.id}. Open the instrument to review the evidence.`);
  return trigger;
}

const runLimit = 60;
const count = (runs: RunVerdict[]) => runs.filter(r => r.verdict === 'affected').length;

function describeRuns(a: Assessment, runs: RunVerdict[], owners: Map<string, string>, dev?: Deviation | null) {
  const decisions = new Map(dev?.runs.map(r => [r.bookingId, r.disposition]));
  const instruments = new Map(a.chain?.levels.flatMap(l => (l.assessment?.runs ?? []).map(r => [r.bookingId, l.instrumentId] as const)));
  return runs.slice(0, runLimit).map(r => ({
    run: r.bookingId, instrument: instruments.get(r.bookingId) ?? a.instrumentId, owner: owners.get(r.ownerId) ?? r.ownerId,
    project: r.projectKey, method: r.methodId, verdict: r.verdict, reasons: r.reasons,
    samples: r.samples.slice(0, 10), omittedSamples: Math.max(0, r.samples.length - 10),
    ...(decisions.has(r.bookingId) ? { disposition: decisions.get(r.bookingId) } : {}),
  }));
}

export async function impactSummary(s: Session, a: Assessment, dev?: Deviation | null, stale = false) {
  const runs = allRuns(a);
  const affected = count(runs);
  const owners = new Map((await s.store.listPeople(s.lab.id)).map(p => [p.id, p.name]));
  const groups = new Map<string, { owner: string; project: string; affected: number; cleared: number }>();
  for (const r of runs) {
    const id = JSON.stringify([r.ownerId, r.projectKey]);
    const g = groups.get(id) ?? { owner: owners.get(r.ownerId) ?? r.ownerId, project: r.projectKey, affected: 0, cleared: 0 };
    g[r.verdict]++;
    groups.set(id, g);
  }
  const trace = a.chain?.levels.map(l => ({ instrument: l.instrumentId, via: l.questionedBy, status: l.status, note: l.note }));
  const groupList = Array.from(groups.values());
  const ins = s.instruments.find(i => i.id === a.instrumentId);
  const toLock = a.chain?.totals.locked ?? [a.instrumentId];
  const upcoming = a.chain?.levels.filter(l => l.lock).flatMap(l => l.assessment?.upcomingBookingIds ?? []) ?? a.upcomingBookingIds;
  return {
    message: `${stale ? 'Outdated assessment. Recompute it in Asfound before proceeding. ' : ''}${a.instrumentId} · ${affected} runs for review, ${runs.length - affected} cleared by the recorded rules.`,
    path: dev ? '/deviation/' + encodeURIComponent(dev.id) : '/impact/' + encodeURIComponent(a.triggerEventId),
    data: {
      assessmentId: a.id, asOf: a.assessedAt, stale, failure: ins ? failureHeadline(ins, a.failures) : a.instrumentId,
      points: a.failures.map(f => ({ parameter: f.parameterKey, unit: f.unit, windows: f.failingPoints })),
      affected, cleared: runs.length - affected, groups: groupList.slice(0, runLimit), omittedGroups: Math.max(0, groupList.length - runLimit),
      runs: describeRuns(a, runs, owners, dev), omitted: Math.max(0, runs.length - runLimit), trace, traceTruncated: !!a.chain?.truncated,
      deviation: dev ? { number: dev.number, status: dev.status, pendingDecisions: dev.runs.filter(r => r.verdict === 'affected' && !r.disposition).length } : null,
      ifOpened: dev ? undefined : { lock: toLock, upcomingBookingsAtAssessment: upcoming.length, jiraOwnerIssues: groupList.filter(g => g.affected).length,
        serviceRequests: 1, confluenceReports: 1, realAtlassianWrites: true },
    },
  };
}

// Change one observation, hold other measurements and assessment time fixed. No call to a write service.
async function compare(s: Session, p: Payload, ins: Instrument, trigger: EvidenceEvent, a: Assessment) {
  const error = number(p.compareError, 'compareError');
  const only = a.failures.length === 1 ? a.failures[0] : undefined;
  const param = parameterOf(ins, { parameter: p.parameter ?? only?.parameterKey });
  const point = p.point == null
    ? (only?.parameterKey === param.key && only.failingPoints.length === 1 ? only.failingPoints[0].point : null)
    : number(p.point, 'point');
  const prev = trigger.results.find(r => r.parameterKey === param.key && r.point === point);
  if (prev?.asFoundError == null) throw new AppError('invalid_input', 'Specify a point with a measured as-found value to compare.');
  const alternate = { ...trigger, results: trigger.results.map(r => r === prev ? { ...r, asFoundError: error } : r) };
  const candidate = failingPoints(ins, alternate).size
    ? await computeAssessment(s.store, s.lab.id, alternate, a.computedAt ?? a.assessedAt) : null;
  const before = allRuns(a).filter(r => r.verdict === 'affected');
  const after = candidate ? allRuns(candidate).filter(r => r.verdict === 'affected') : [];
  const beforeIds = new Set(before.map(r => r.bookingId));
  const afterIds = new Set(after.map(r => r.bookingId));
  const entered = after.filter(r => !beforeIds.has(r.bookingId));
  const exited = before.filter(r => !afterIds.has(r.bookingId));
  const owners = new Map((await s.store.listPeople(s.lab.id)).map(o => [o.id, o.name]));
  return {
    message: `What-if only. ${before.length} runs for review in the record, ${after.length} in the scenario. No record changed.`,
    path: '/impact/' + encodeURIComponent(trigger.id),
    data: {
      hypothetical: true, instrument: ins.id, parameter: param.label, point, pointUnit: param.setPointUnit ?? param.unit,
      recordedError: prev.asFoundError, hypotheticalError: error, unit: param.unit, recordedAffected: before.length,
      hypotheticalAffected: after.length, enteredCount: entered.length, exitedCount: exited.length,
      entered: candidate ? describeRuns(candidate, entered, owners) : [], exited: describeRuns(a, exited, owners),
      omitted: Math.max(0, entered.length - runLimit) + Math.max(0, exited.length - runLimit),
      recommendedLocksAtRecordedError: a.chain?.totals.locked ?? [ins.id], hypotheticalLocks: candidate ? candidate.chain?.totals.locked ?? [ins.id] : [],
      traceTruncated: !!(a.chain?.truncated || candidate?.chain?.truncated),
    },
  };
}

export const showImpact = action(false, async (s, p) => {
  const { store, lab } = s;
  let dev = p.deviation ? await deviation(s, p.deviation) : null;
  const ins = instrumentOf(s, { instrument: p.instrument || dev?.instrumentId });
  if (dev && dev.instrumentId !== ins.id) throw new AppError('invalid_input', 'That deviation belongs to another instrument.');
  const trigger = dev ? await store.getEvidence(lab.id, dev.triggerEventId) : await latestFailure(s, ins);
  if (!trigger) throw new AppError('not_found', 'The original result is unavailable.');
  const a = (dev ? await store.getAssessment(lab.id, dev.assessmentId)
    : await store.latestAssessmentForTrigger(lab.id, trigger.id)) as Assessment | null;
  if (!a) throw new AppError('not_found', 'Open the result in Asfound and recompute the assessment.');
  const { stale } = await staleness(store, lab.id, trigger, a);
  if (p.compareError != null) {
    if (stale) throw new AppError('stale', 'Recompute the assessment before comparing scenarios.');
    return compare(s, p, ins, trigger, a);
  }
  dev ??= await deviationForTrigger(store, lab.id, trigger.id);
  return impactSummary(s, a, dev, stale);
});

export const openDeviation = action(true, async (s, p) => {
  const { store, accountId, lab, now, invocation } = s;
  const trigger = await latestFailure(s, instrumentOf(s, p));
  const latest = await store.latestAssessmentForTrigger(lab.id, trigger.id);
  if (!latest || latest.id !== p.assessmentId) throw new AppError('stale', 'Use show-impact to review the latest assessment and confirm its ID.');
  let dev = await open(store, lab.id, { triggerEventId: trigger.id, assessmentId: latest.id }, accountId, now.toISOString());
  // Work only as the caller. Resume in Asfound (same artifact leases) when the time budget runs low.
  let artifacts = dev.artifacts;
  try {
    for (let i = 0; i < 8 && dev.status === 'opening' && Date.now() - now.getTime() < 10_000; i++) {
      const step = await advance(store, lab.id, dev.id, { as: 'user', accountId, context: invocation }, new Date().toISOString());
      dev = step.deviation;
      artifacts = step.artifacts;
      if (step.done || artifacts.some(a => a.status === 'working' || a.errorCode === 'retry_later')) break;
    }
  } catch { /* The deviation is saved. The page recovers unfinished steps. */ }
  const created = artifacts.filter(a => a.status === 'created').length;
  return { path: '/deviation/' + encodeURIComponent(dev.id),
    message: `${dev.number} is ${dev.status}. ${created} of ${artifacts.length} Atlassian records verified.` +
      (created < artifacts.length ? ' Open the deviation in Asfound to finish or retry.' : ''),
    data: { deviation: dev.number, status: dev.status, created,
      records: artifacts.map(a => ({ kind: a.kind, key: a.externalKey, status: a.status, url: a.url, error: a.errorCode })) } };
});

export const recordDisposition = action(true, async (s, p) => {
  const dev = await deviation(s, p.deviation);
  const runId = text(p.run, 'run').toLowerCase();
  const matches = dev.runs.filter(r => r.bookingId.toLowerCase() === runId);
  if (matches.length > 1) throw new AppError('invalid_input', 'Several run IDs differ only by case. Review the exact run in Asfound.');
  const run = matches[0];
  if (!run) throw new AppError('not_found', 'Use a run ID from this deviation.');
  if (run.disposition) throw new AppError('stale', 'This run already has a decision. Review it in Asfound before changing it.');
  const people = await s.store.listPeople(s.lab.id);
  const owner = people.find(o => o.id === run.ownerId);
  const caller = people.find(o => o.accountId === s.accountId);
  if (s.lab.id !== 'sample' && owner?.accountId !== s.accountId && caller?.role !== 'manager' && caller?.role !== 'qa') {
    throw new AppError('forbidden', 'Only the run owner, a manager or QA can decide this run in Lab desk.');
  }
  const { run: saved, remaining } = await dispose(s.store, s.lab.id, {
    deviationId: dev.id, bookingId: run.bookingId, expectedVersion: run.rowVersion,
    disposition: text(p.disposition, 'disposition').toLowerCase(), justification: p.justification == null ? '' : text(p.justification, 'justification', 2000),
  }, s.accountId, s.now.toISOString());
  return { path: '/deviation/' + encodeURIComponent(dev.id),
    message: `${saved.bookingId} recorded as ${saved.disposition}. ${remaining} runs still need a decision.`,
    data: { deviation: dev.number, run: saved.bookingId, disposition: saved.disposition, remaining } };
});
