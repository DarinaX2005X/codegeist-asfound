// Development only: a stand-in transport for the deviation resolvers when the UI runs outside Jira (vite dev).
// It follows the PLAN contract with the SAMPLE-LAB HPLC-3 scenario, keeps its state in sessionStorage so a page
// refresh resumes where it was, makes the Confluence report fail once ("not connected") and answers one disposition
// with a version conflict, so every state of the screens can be seen. Never part of the production bundle.
import type { Artifact, Deviation, DeviationRun, Reason, RunVerdict } from '@domain/types';
import type { DeviationFull, DeviationView } from './model';

const KEY = 'asfound.devFake.v3';
const NY = '-05:00';
const at = (day: number, hm: string) => {
  const d = new Date(Date.UTC(2026, 11, 14 + day));
  return `${d.toISOString().slice(0, 10)}T${hm}:00.000${NY}`;
};
const exceeds = (setPoint: number | null, error = 1.4): Reason => ({
  code: 'exceeds_tolerance', parameterKey: 'column_oven_temp', unit: '°C', setPoint, pointsUsed: setPoint === null ? [25, 40, 60] : [40], error, pointFailed: true, tolerance: 1.0,
});

const rows: [string, number, string, string, string, string, string[], RunVerdict['verdict'], Reason][] = [
  ['R01', -9, '13:00', '17:30', 'priya', 'STAB', ['STB-L117-2312-25C60-M06-01', '02', '03', '04', '05', '06'], 'affected', exceeds(40)],
  ['R02', -8, '08:30', '13:00', 'daniel', 'REL', ['REL-DS204-2406-001', '002', '003', '004'], 'cleared', { code: 'within_tolerance', parameterKey: 'column_oven_temp', unit: '°C', setPoint: 25, pointsUsed: [25], error: 0.2, pointFailed: false, tolerance: 2.0 }],
  ['R03', -8, '13:30', '19:00', 'maya', 'PD', ['PD204-PC-U07-S01', 'S02', 'S03', 'S04'], 'cleared', { code: 'within_tolerance', parameterKey: 'column_oven_temp', unit: '°C', setPoint: 40, pointsUsed: [40], error: 1.4, pointFailed: true, tolerance: 2.0 }],
  ['R04', -7, '08:00', '14:30', 'priya', 'STAB', ['STB-L117-2312-40C75-M06-01', '02', '03', '04', '05', '06'], 'affected', exceeds(40)],
  ['R05', -7, '15:00', '18:00', 'lukas', 'REL', ['REL-L117-2406-011', '012', '013'], 'cleared', { code: 'not_used_by_method', parameterKey: 'column_oven_temp', unit: '°C' }],
  ['R06', -6, '08:30', '16:00', 'daniel', 'REL', ['REL-L117-2406-001', '002', '003', '004', '005', '006'], 'affected', exceeds(40)],
  ['R07', -5, '09:00', '14:00', 'aiko', 'PD', ['PD204-PC-U08-S01', 'S02'], 'cleared', { code: 'within_tolerance', parameterKey: 'column_oven_temp', unit: '°C', setPoint: 60, pointsUsed: [60], error: 0.4, pointFailed: false, tolerance: 1.0 }],
  ['R08', -5, '14:30', '19:30', 'priya', 'STAB', ['STB-L117-2312-5C-M06-01', '02', '03', '04', '05', '06'], 'affected', exceeds(40)],
  ['R09', -4, '08:30', '13:30', 'daniel', 'REL', ['REL-L117-2406-007', '008', '009', '010'], 'affected', exceeds(40)],
  ['R10', -4, '14:00', '18:30', 'maya', 'PD', ['PD204-PC-U07-S05', 'S06', 'S07', 'S08'], 'cleared', { code: 'within_tolerance', parameterKey: 'column_oven_temp', unit: '°C', setPoint: 40, pointsUsed: [40], error: 1.4, pointFailed: true, tolerance: 2.0 }],
  ['R11', -3, '09:00', '15:00', 'lukas', 'TT', ['TT204-CMO1-PV-01', '02', '03', '04', '05', '06'], 'affected', exceeds(40)],
  ['R12', -2, '08:30', '13:00', 'priya', 'STAB', ['STB-L117-2312-25C60-M09-01', '02', '03', '04', '05', '06'], 'affected', exceeds(40)],
  ['R13', -2, '13:30', '17:30', 'lukas', 'TT', ['TT204-CMO1-PV-07', '08', '09', '10', '11', '12'], 'affected', exceeds(null)],
  ['R14', -1, '07:00', '09:30', 'daniel', 'REL', ['REL-L117-2406-014', '015', '016', '017', '018'], 'affected', exceeds(40)],
];
const methodOf: Record<string, string> = { R02: 'M-SEC-204', R03: 'M-RPP-204', R05: 'M-BNOH-301', R07: 'M-PEP-204', R10: 'M-RPP-204' };

function expand(first: string, rest: string[]) {
  const base = first.slice(0, first.length - rest[0].length);
  return [first, ...rest.slice(1).map((s) => base + s)];
}

const verdicts: RunVerdict[] = rows.map(([id, day, s, e, owner, project, samples, verdict, reason]) => ({
  bookingId: id, ownerId: owner, projectKey: project, methodId: methodOf[id] ?? 'M-RPA-117',
  samples: expand(samples[0], samples), start: at(day, s), end: at(day, e), verdict, reasons: [reason],
}));

const view: DeviationView = {
  instrument: { id: 'HPLC-3', name: 'Agilent 1260 Infinity II LC', status: 'locked', lockReason: 'DEV-002: column oven out of tolerance', parameters: [{ key: 'column_oven_temp', label: 'Column oven temperature', unit: '°C' }] },
  failures: [{
    parameterKey: 'column_oven_temp', label: 'Column oven temperature', unit: '°C', acceptanceLimit: 1.0, adjusted: true,
    failingPoints: [{ point: 40, error: 1.4, start: at(-9, '11:30'), startEvidenceId: 'ev-oven-wk', startEvidenceKind: 'check', startCheckCode: 'OVEN-WK', end: at(-1, '10:00') }],
    windowStart: at(-9, '11:30'), windowEnd: at(-1, '10:00'), ignoredEvidence: [],
  }],
  runs: verdicts,
  people: { priya: 'Priya Raman', daniel: 'Daniel Reyes', maya: 'Maya Okafor', aiko: 'Aiko Tanaka', lukas: 'Lukas Hoffmann', jordan: 'Jordan Ellis' },
  projects: { STAB: 'API-117 stability study', REL: 'QC release testing', PD: 'mAb-204 process development', TT: 'Tech transfer to CMO' },
  methods: { 'M-RPA-117': 'RP-HPLC assay, API-117', 'M-SEC-204': 'SEC-HPLC aggregates, mAb-204', 'M-RPP-204': 'RP-HPLC purity, mAb-204', 'M-PEP-204': 'Peptide map, mAb-204', 'M-BNOH-301': 'Benzyl alcohol content' },
  accountNames: { 'acc-jordan': 'Jordan Ellis', 'acc-daniel': 'Daniel Reyes', 'acc-priya': 'Priya Raman' },
};

function artifact(kind: Artifact['kind'], ownerId: string | null, projectKey: string | null): Artifact {
  return {
    id: `a-${kind}-${ownerId ?? 'x'}-${projectKey ?? 'x'}`, labId: 'sample', deviationId: 'dev-002', kind,
    opKey: `dev-002:${kind}:${ownerId ?? ''}:${projectKey ?? ''}`, ownerId, projectKey, status: 'pending', leaseUntil: null,
    externalKey: null, externalId: null, url: null, errorCode: null, errorMessage: null, attempts: 0, updatedAt: at(0, '09:40'),
  };
}

interface FakeState { dev: Deviation; failedOnce: boolean; staleOnce: boolean }

function fresh(): FakeState {
  const runs: DeviationRun[] = verdicts.map((v) => ({
    bookingId: v.bookingId, verdict: v.verdict, reasons: v.reasons, ownerId: v.ownerId, projectKey: v.projectKey,
    disposition: null, justification: '', decidedBy: null, decidedAt: null, rowVersion: 1,
  }));
  return {
    failedOnce: false,
    staleOnce: false,
    dev: {
      id: 'dev-002', labId: 'sample', number: 'DEV-002', instrumentId: 'HPLC-3', triggerEventId: 'cal-1', assessmentId: 'as-1',
      status: 'opening', openedBy: 'acc-jordan', openedAt: at(0, '09:40'), closedAt: null, closedBy: null, runs,
      artifacts: [artifact('owner_issue', 'priya', 'STAB'), artifact('owner_issue', 'daniel', 'REL'), artifact('owner_issue', 'lukas', 'TT'), artifact('jsm_request', null, null), artifact('confluence_report', null, null)],
      rowVersion: 1,
    },
  };
}

const load = (): FakeState => { try { const s = sessionStorage.getItem(KEY); if (s) return JSON.parse(s); } catch { /* fresh */ } return fresh(); };
const save = (s: FakeState) => sessionStorage.setItem(KEY, JSON.stringify(s));
const latency = (ms: number) => new Promise((r) => setTimeout(r, ms)); // the network's wait, not the UI's

function full(s: FakeState): DeviationFull {
  const affected = s.dev.runs.filter((r) => r.verdict === 'affected');
  const decided = affected.filter((r) => r.disposition).length;
  const pending = s.dev.artifacts.filter((a) => a.status === 'pending' || a.status === 'working').length;
  return {
    ...s.dev, warnings: [], view: {
      ...view, progress: { affected: affected.length, decided, pendingArtifacts: pending, canClose: decided === affected.length && s.dev.status === 'open', closeBlockedReason: null },
    },
  };
}

const closedDev001: DeviationFull = {
  id: 'dev-001', labId: 'sample', number: 'DEV-001', instrumentId: 'INC-ST-1', triggerEventId: 'map-160', assessmentId: 'as-0',
  status: 'closed', openedBy: 'acc-jordan', openedAt: '2026-07-07T09:10:00.000-04:00', closedAt: '2026-07-21T16:05:00.000-04:00', closedBy: 'acc-jordan',
  runs: Array.from({ length: 8 }, (_, i) => ({ bookingId: `I0${i + 1}`, verdict: i < 6 ? 'affected' : 'cleared', reasons: [], ownerId: 'maya', projectKey: 'PD', disposition: i < 6 ? (['accept', 'accept', 'accept', 'retest', 'retest', 'discard'] as const)[i] : null, justification: '', decidedBy: 'acc-jordan', decidedAt: null, rowVersion: 2 })),
  artifacts: [], rowVersion: 4,
  view: {
    instrument: { id: 'INC-ST-1', name: 'Heratherm incubator' },
    failures: [{ parameterKey: 'temperature', label: 'Temperature', unit: '°C', acceptanceLimit: 1.0, adjusted: true, failingPoints: [{ point: 37, error: 1.3, start: '2026-06-07T08:00:00.000-04:00', startEvidenceId: null, startEvidenceKind: 'check', startCheckCode: 'INC-DAILY', end: '2026-07-07T08:30:00.000-04:00' }], windowStart: null, windowEnd: '2026-07-07T08:30:00.000-04:00', ignoredEvidence: [] }],
    people: view.people, accountNames: view.accountNames,
  },
};

export async function fakeInvoke(key: string, payload: unknown): Promise<unknown> {
  const p = (payload ?? {}) as Record<string, unknown>;
  const s = load();
  const ok = (data: unknown) => ({ ok: true, data });
  if (key === 'lab.get') return ok({ lab: { id: 'sample', timeZone: 'America/New_York' }, sampleLoaded: true, hasOwnInstruments: false });
  if (key === 'deviation.get') { await latency(250); return p.id === 'dev-001' ? ok(closedDev001) : ok(full(s)); }
  if (key === 'deviation.list') { await latency(250); return ok({ deviations: [full(s), closedDev001] }); }
  if (key === 'issue.context') {
    await latency(250);
    return ok({ labId: 'sample', kind: 'owner_issue', ownerId: 'priya', projectKey: 'STAB', deviation: full(s), runs: s.dev.runs.filter((r) => r.ownerId === 'priya') });
  }
  if (key === 'deviation.advance') {
    await latency(900);
    const next = s.dev.artifacts.find((a) => a.status === 'pending' || a.status === 'working');
    if (next) {
      next.attempts += 1;
      if (next.kind === 'confluence_report' && !s.failedOnce) {
        s.failedOnce = true;
        Object.assign(next, { status: 'failed', errorCode: 'confluence_not_connected', errorMessage: 'Confluence is not connected to this site yet, so the impact assessment page could not be written. Connect Confluence in Settings, then retry.' });
      } else {
        const n = { owner_issue: { priya: 12, daniel: 13, lukas: 14 }[next.ownerId ?? ''] ?? 15, jsm_request: 7, confluence_report: 0 }[next.kind as 'owner_issue'] ?? 0;
        const isPage = next.kind === 'confluence_report';
        Object.assign(next, {
          status: 'created',
          externalKey: isPage ? '1802241' : next.kind === 'jsm_request' ? `ASFSD-${n}` : `ASF-${n}`,
          url: isPage ? 'https://one-atlas-unqf.atlassian.net/wiki/spaces/ASF/pages/1802241' : `https://one-atlas-unqf.atlassian.net/browse/${next.kind === 'jsm_request' ? 'ASFSD' : 'ASF'}-${n}`,
        });
      }
    }
    const done = !s.dev.artifacts.some((a) => a.status === 'pending' || a.status === 'working');
    if (s.dev.status === 'opening') s.dev.status = 'open';
    save(s);
    return ok({ deviation: full(s), artifacts: s.dev.artifacts, done });
  }
  if (key === 'deviation.retry') {
    await latency(300);
    const a = s.dev.artifacts.find((x) => x.id === p.artifactId);
    if (a) Object.assign(a, { status: 'pending', errorCode: null, errorMessage: null });
    save(s);
    return ok({ artifact: a });
  }
  if (key === 'deviation.dispose') {
    await latency(500);
    const run = s.dev.runs.find((r) => r.bookingId === p.bookingId)!;
    if (run.bookingId === 'R06' && !s.staleOnce) {
      s.staleOnce = true;
      Object.assign(run, { disposition: 'retest', justification: '', decidedBy: 'acc-daniel', decidedAt: at(0, '10:02'), rowVersion: run.rowVersion + 1 });
      save(s);
      return { ok: false, error: { code: 'stale', message: 'Someone recorded this run a moment ago.', retryable: false, details: { current: run, decidedByName: 'Daniel Reyes' } } };
    }
    if (p.expectedVersion !== run.rowVersion) return { ok: false, error: { code: 'stale', message: 'Someone recorded this run a moment ago.', retryable: false, details: { current: run, decidedByName: 'Jordan Ellis' } } };
    if (p.disposition === 'accept' && !String(p.justification ?? '').trim()) return { ok: false, error: { code: 'invalid_input', message: 'Write why the result can stand.', retryable: false, field: 'justification' } };
    Object.assign(run, { disposition: p.disposition, justification: p.disposition === 'accept' ? String(p.justification) : '', decidedBy: 'acc-jordan', decidedAt: new Date().toISOString(), rowVersion: run.rowVersion + 1 });
    save(s);
    return ok({ run, deviationStatus: s.dev.status });
  }
  if (key === 'deviation.close') {
    await latency(1200);
    if (p.expectedVersion !== s.dev.rowVersion) return { ok: false, error: { code: 'stale', message: 'The deviation changed. Reload it and close again.', retryable: false } };
    Object.assign(s.dev, { status: 'closed', closedAt: new Date().toISOString(), closedBy: 'acc-jordan', rowVersion: s.dev.rowVersion + 1 });
    save(s);
    return ok({ ...full(s), warnings: ['ASF-13 stayed in its status: its workflow has no transition to Done.'] });
  }
  if (key === 'dev.reset') { sessionStorage.removeItem(KEY); return ok({}); }
  return { ok: false, error: { code: 'not_built', message: 'Not available outside Jira.', retryable: false } };
}
