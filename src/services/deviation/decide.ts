// Dispositions and closure (PLAN impact mechanism step 9). A disposition is one version-checked update of one run; closure
// is a version-checked status change followed by resumable effects (report version, issue transitions, unlock) whose
// failures are reported as warnings and never undo the closure.
import { AppError } from '../../domain/result';
import type { Deviation, DeviationRun, Disposition, LabId } from '../../domain/types';
import type { Store } from '../../store/store';
import { getAtlassian, type AtlassianClient } from '../../adapters/atlassian/client';
import { accountNames, addComment, adfBullets, adfDoc, adfPara, adfText, transitionToDone } from '../../adapters/atlassian/jira';
import { updatePage } from '../../adapters/atlassian/confluence';
import { isRestored } from '../evidence/record';
import { buildReport } from './advance';
import { loadDeviationContext, personName, type Actor } from './context';

const DISPOSITIONS: Disposition[] = ['retest', 'accept', 'discard'];
const LABEL: Record<Disposition, string> = { retest: 'retest', accept: 'accept', discard: 'discard' };

export interface DisposePayload { deviationId?: unknown; bookingId?: unknown; disposition?: unknown; justification?: unknown; expectedVersion?: unknown }

export async function dispose(store: Store, labId: LabId, p: DisposePayload, accountId: string | null, now: string, client?: AtlassianClient): Promise<{ run: DeviationRun; deviationStatus: Deviation['status']; remaining: number }> {
  if (typeof p.deviationId !== 'string' || typeof p.bookingId !== 'string') throw new AppError('invalid_input', 'Which run of which deviation?', { field: 'bookingId' });
  if (!DISPOSITIONS.includes(p.disposition as Disposition)) throw new AppError('invalid_input', 'Choose retest, accept or discard.', { field: 'disposition' });
  const disposition = p.disposition as Disposition;
  const justification = typeof p.justification === 'string' ? p.justification.trim().slice(0, 2000) : '';
  if (disposition === 'accept' && justification.length < 10) {
    throw new AppError('invalid_input', 'Accepting a run needs a justification a reviewer can follow (why the result still holds).', { field: 'justification' });
  }
  if (typeof p.expectedVersion !== 'number') throw new AppError('invalid_input', 'The run version is missing; reload the deviation.', { field: 'expectedVersion' });
  const dev = await store.getDeviation(labId, p.deviationId);
  if (!dev) throw new AppError('not_found', 'This deviation does not exist in this lab.', { field: 'deviationId' });
  if (dev.status === 'closed') throw new AppError('forbidden', `${dev.number} is closed; its dispositions can no longer change.`);
  const run = dev.runs.find((r) => r.bookingId === p.bookingId);
  if (!run) throw new AppError('not_found', `Run ${p.bookingId} is not part of ${dev.number}.`, { field: 'bookingId' });
  if (run.verdict !== 'affected') throw new AppError('invalid_input', `Run ${run.bookingId} was cleared, so it needs no disposition.`, { field: 'bookingId' });

  const saved = await store.updateDeviationRun(labId, dev.id, run.bookingId, { disposition, justification, decidedBy: accountId, decidedAt: now }, p.expectedVersion);
  if (!saved) {
    const fresh = await store.getDeviation(labId, dev.id);
    const current = fresh?.runs.find((r) => r.bookingId === run.bookingId) ?? null;
    let decidedByName: string | null = null;
    if (current?.decidedBy) decidedByName = (await accountNames(client ?? getAtlassian(), 'user', [current.decidedBy]).catch(() => ({} as Record<string, string>)))[current.decidedBy] ?? null;
    const who = decidedByName ?? 'Someone';
    throw new AppError('stale', current?.disposition
      ? `${who} just recorded ${LABEL[current.disposition]} for ${run.bookingId}. Review it before changing it.`
      : `${run.bookingId} changed a moment ago. Review it before recording your decision.`,
    { details: { current: current ? { ...current, decidedByName } : null } });
  }
  const after = (await store.getDeviation(labId, dev.id))!;
  const remaining = after.runs.filter((r) => r.verdict === 'affected' && !r.disposition).length;
  return { run: saved, deviationStatus: after.status, remaining };
}

export function closeBlocker(dev: Deviation): string | null {
  if (dev.status === 'closed') return `${dev.number} is already closed.`;
  const open = dev.runs.filter((r) => r.verdict === 'affected' && !r.disposition).length;
  if (open) return `${open} affected run${open === 1 ? '' : 's'} still need${open === 1 ? 's' : ''} a disposition.`;
  if (dev.artifacts.some((a) => a.status === 'pending' || a.status === 'working')) return 'The issues, request and report are still being created.';
  return null;
}

export async function closeDeviation(store: Store, labId: LabId, deviationId: string, expectedVersion: unknown, actor: Actor, now: string, client?: AtlassianClient): Promise<{ deviation: Deviation; warnings: string[] }> {
  if (typeof expectedVersion !== 'number') throw new AppError('invalid_input', 'The deviation version is missing; reload it.', { field: 'expectedVersion' });
  const dev = await store.getDeviation(labId, deviationId);
  if (!dev) throw new AppError('not_found', 'This deviation does not exist in this lab.', { field: 'deviationId' });
  if (dev.status === 'closed') return { deviation: dev, warnings: [] };
  const blocker = closeBlocker(dev);
  if (blocker) throw new AppError('invalid_input', `${dev.number} cannot close yet: ${blocker}`);
  const closed = await store.updateDeviationStatus(labId, dev.id, { status: 'closed', closedAt: now, closedBy: actor.accountId }, expectedVersion);
  if (!closed) throw new AppError('stale', `${dev.number} changed a moment ago. Reload it and close again.`, { details: { current: await store.getDeviation(labId, dev.id) } });

  const warnings: string[] = [];
  const api = client ?? getAtlassian();
  const ctx = await loadDeviationContext(store, labId, dev.id);

  // 1. Report: a new version with the disposition table and the closing record.
  const report = ctx.deviation.artifacts.find((a) => a.kind === 'confluence_report' && a.status === 'created' && a.externalId);
  if (report) {
    try {
      const ids = ctx.deviation.runs.map((r) => r.decidedBy).concat([ctx.deviation.openedBy, ctx.deviation.closedBy]).filter((x): x is string => !!x);
      const names = await accountNames(api, actor.as, ids);
      const out = buildReport(ctx, actor, true, names);
      const r = await updatePage(api, actor.as, report.externalId!, out.title, out.storageWithoutTrace, `${dev.number} closed`);
      if (!r.ok) warnings.push(`The report page was not updated: ${r.message}`);
    } catch (e) {
      warnings.push(`The report page was not updated (${e instanceof Error ? e.message.slice(0, 160) : 'error'}).`);
    }
  } else {
    warnings.push('There is no report page to update; the closure is recorded in Asfound.');
  }

  // 2. Owner issues: a comment with the decisions, then a done-category transition when the workflow has one.
  for (const a of ctx.deviation.artifacts.filter((x) => x.kind === 'owner_issue' && x.status === 'created' && x.externalKey)) {
    const mine = ctx.deviation.runs.filter((r) => r.verdict === 'affected' && r.ownerId === a.ownerId && r.projectKey === a.projectKey);
    try {
      await addComment(api, actor.as, a.externalKey!, adfDoc(
        adfPara(adfText(`${dev.number} is closed. Decisions for ${personName(ctx, a.ownerId)}, ${a.projectKey}:`)),
        adfBullets(mine.map((r) => [adfText(`${r.bookingId}: ${r.disposition}${r.justification ? `, "${r.justification}"` : ''}`)])),
      ));
      await transitionToDone(api, actor.as, a.externalKey!);
    } catch {
      warnings.push(`${a.externalKey} could not be moved to done.`);
    }
  }

  // 3. Unlock only what good evidence after the failure shows good again; the rest stays locked with a reason.
  const lockedHere = [...ctx.instruments.values()].filter((i) => i.status === 'locked' && i.lockedByDeviationId === dev.id);
  for (const ins of lockedHere) {
    const ok = await isRestored(store, labId, closed, ins);
    const patch = ok
      ? { status: 'in_service' as const, lockReason: null, lockedByDeviationId: null }
      : { status: 'locked' as const, lockReason: `${dev.number} closed; locked until a passing calibration or check shows it good again.`, lockedByDeviationId: dev.id };
    const done = await store.updateInstrumentStatus(labId, ins.id, patch, ins.rowVersion);
    if (!ok) warnings.push(`${ins.name} stays locked until a passing calibration or check is recorded for it.`);
    else if (!done) warnings.push(`${ins.name} changed a moment ago and was not unlocked; record a passing result to release it.`);
  }

  return { deviation: (await store.getDeviation(labId, dev.id))!, warnings };
}
