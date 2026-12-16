// Development only: answers instrument.get, impact.inputs, evidence.record, impact.get, impact.recompute and
// deviation.open with the real engine over dev/data.ts, the way the resolvers agreed with deviation-core and lab-core do.
// Every other key goes to the deviation screens' own dev transport. State lives in sessionStorage so a reload of
// /impact/<eventId> finds what was recorded. Never part of the production bundle (see ../dev.ts).
import { assessImpact, ImpactInputError, type EvidenceEvent } from '@domain/impact';
import { lastGoodEvidence } from '../../../../../src/services/board/health';
import { bookings, evidence as seedEvidence, instrument, methods, people, projects, T, TZ } from './data';

type Stored = { events: EvidenceEvent[]; assessments: Record<string, unknown>; deviation: string | null };
const KEY = 'asfound.impact-ui.dev.v1';
const load = (): Stored => {
  try { const s = sessionStorage.getItem(KEY); if (s) return JSON.parse(s); } catch { /* fresh */ }
  return { events: [], assessments: {}, deviation: null };
};
const save = (s: Stored) => sessionStorage.setItem(KEY, JSON.stringify(s));
const ok = (data: unknown) => ({ ok: true, data });
const fail = (code: string, message: string, field?: string, details?: unknown) => ({ ok: false, error: { code, message, retryable: false, field, details } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function allEvidence(s: Stored): EvidenceEvent[] {
  const recorded = new Map(s.events.map((e) => [e.id, e]));
  const merged = seedEvidence.map((e) => recorded.get(e.id) ?? e);
  for (const e of s.events) if (!seedEvidence.some((x) => x.id === e.id)) merged.push(e);
  return merged.sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
}

function detail(s: Stored) {
  const ev = allEvidence(s);
  const visit = ev.find((e) => e.id === 'ev-hplc3-visit-pending' && e.results.length === 0);
  const now = Date.now();
  const recent = bookings.filter((b) => Date.parse(b.end) >= now - 30 * 86400e3 && Date.parse(b.start) <= now + 60 * 86400e3);
  const open = s.deviation;
  return {
    instrument: {
      ...instrument,
      status: open ? 'locked' : instrument.status,
      lockReason: open ? 'Column oven out of tolerance, DEV-002' : null,
      lockedByDeviationId: open,
      health: open ? 'locked' : visit ? 'pending_result' : 'due_soon',
      daysToDue: 0,
      lastGoodEvidence: lastGoodEvidence(instrument, ev as Parameters<typeof lastGoodEvidence>[1]),
      openDeviation: open ? { id: open, number: 'DEV-002', status: 'open', instrumentId: 'HPLC-3', openedAt: new Date().toISOString(), closedAt: null, affected: 9, cleared: 5, decided: 0 } : null,
      maintenance: null,
      pendingVisit: visit ? { evidenceId: visit.id, measuredAt: visit.measuredAt } : null,
    },
    evidence: [...ev].reverse(),
    bookings: recent,
    people, projects, methods: methods.map((m) => ({ id: m.id, name: m.name })),
    deviations: open ? [{ id: open, number: 'DEV-002', status: 'open', instrumentId: 'HPLC-3', openedAt: new Date().toISOString(), closedAt: null, affected: 9, cleared: 5, decided: 0 }] : [],
    timeZone: TZ, today: T,
  };
}

function impactView(s: Stored, eventId: string) {
  const event = allEvidence(s).find((e) => e.id === eventId);
  if (!event) return null;
  return {
    event, instrument, assessment: s.assessments[eventId] ?? null, stale: false,
    deviation: s.deviation ? { id: s.deviation, number: 'DEV-002', status: 'open' } : null,
    people, projects, methods, bookings, evidence: allEvidence(s), timeZone: TZ,
  };
}

export async function devInvoke(key: string, payload: unknown, next: (k: string, p: unknown) => Promise<unknown>): Promise<unknown> {
  const p = (payload ?? {}) as Record<string, any>;
  const s = load();
  switch (key) {
    case 'lab.get':
      return ok({ lab: { id: 'sample', name: 'Northgate Biologics', timeZone: TZ, isSample: true }, sampleLoaded: true, hasOwnInstruments: false });
    case 'instrument.get':
      await wait(300);
      if (p.id !== 'HPLC-3') return fail('not_found', `There is no instrument ${p.id} in this lab.`);
      return ok(detail(s));
    case 'impact.inputs':
      await wait(250);
      return ok({ instrument, evidence: allEvidence(s), bookings, methods, assessedAt: new Date().toISOString() });
    case 'evidence.record': {
      await wait(700);
      if (Date.parse(p.measuredAt) > Date.now()) return fail('invalid_time', 'The measurement time is in the future. Enter when the values were measured.', 'measuredAt');
      const id = p.visitId ?? `ev-${Date.now().toString(36)}`;
      const outcome = (p.results as { parameterKey: string; asFoundError: number | null }[]).some((r) => {
        const par = instrument.parameters.find((x) => x.key === r.parameterKey);
        return par && typeof r.asFoundError === 'number' && Math.abs(r.asFoundError) > par.acceptanceLimit + 1e-9;
      }) ? 'fail' : 'pass';
      const event = {
        id, labId: 'sample', instrumentId: p.instrumentId, kind: p.kind, checkCode: p.checkCode, measuredAt: p.measuredAt, outcome,
        covers: p.covers, results: p.results, certificateRef: p.certificateRef, note: p.note,
        recordedAt: new Date().toISOString(), recordedByAccountId: 'dev',
      } as EvidenceEvent;
      s.events = [...s.events.filter((e) => e.id !== id), event];
      let assessment = null;
      try {
        const a = assessImpact({ instrument, trigger: event, evidence: allEvidence(s), bookings, methods, assessedAt: new Date().toISOString() });
        assessment = { ...a, id: `as-${id}`, labId: 'sample', computedAt: new Date().toISOString(), chain: null };
        s.assessments[id] = assessment;
      } catch (e) {
        if (!(e instanceof ImpactInputError && e.code === 'trigger_not_failing')) return fail('invalid_input', e instanceof Error ? e.message : 'Invalid result.');
      }
      save(s);
      return ok({ event, assessment, message: assessment ? undefined : 'Every value is inside its limit. Recorded as passing evidence.' });
    }
    case 'impact.get':
    case 'impact.recompute': {
      await wait(350);
      const v = impactView(s, p.eventId);
      return v ? ok(v) : fail('not_found', 'This result is not on record any more. Open the instrument to record it again.');
    }
    case 'deviation.open':
      await wait(900);
      s.deviation = 'dev-002';
      save(s);
      return ok({ deviation: { id: 'dev-002', number: 'DEV-002', status: 'opening' } });
    case 'dev.resetImpact':
      sessionStorage.removeItem(KEY);
      return ok({});
    default:
      return next(key, payload);
  }
}
