// npm run judge: the two-minute judge path (PROJECT.md) as a command, on the in-memory store and a recording Atlassian fake.
// Each step calls the same resolvers and actions the UI and Rovo call. A step whose part is not built yet reports
// NOT BUILT (and the command exits non-zero) so this command shows progress across stages. Expected numbers: SAMPLE-LAB.md.
import { SITE_PAGE_KEY } from '../src/domain/forge-keys';
import { setStore, MemoryStore } from '../src/store';
import { setAtlassian } from '../src/adapters/atlassian/client';
import { dispatch } from '../src/resolvers';
import { assessImpact } from '../src/domain/impact';
import type { Result } from '../src/domain/result';
import { input, visit } from '../tests/domain/fixtures/hplc3';
import { fakeAtlassian } from './judge/fake-atlassian';

type Outcome = 'PASS' | 'FAIL' | 'NOT BUILT';
class NotBuilt extends Error {}
class Failed extends Error {}

const store = new MemoryStore();
setStore(store);
const atlassian = fakeAtlassian();
setAtlassian(atlassian.client);

const context = { moduleKey: SITE_PAGE_KEY, environmentType: 'DEVELOPMENT', extension: {} };
const ACCOUNT = 'judge-account';

async function call<T>(key: string, payload: Record<string, unknown>): Promise<T> {
  const r = (await dispatch(key, payload, context, ACCOUNT)) as Result<T>;
  if (r.ok) return r.data;
  if (r.error.code === 'not_built') throw new NotBuilt(r.error.message);
  throw new Failed(`${key} answered ${r.error.code}: ${r.error.message}`);
}
async function refused(key: string, payload: Record<string, unknown>): Promise<{ code: string; message: string }> {
  const r = (await dispatch(key, payload, context, ACCOUNT)) as Result<unknown>;
  if (r.ok) throw new Failed(`${key} should have been refused but succeeded`);
  if (r.error.code === 'not_built') throw new NotBuilt(r.error.message);
  return r.error;
}
function expect(cond: unknown, what: string) {
  if (!cond) throw new Failed(what);
}

/** T = the day the sample lab is loaded, midnight in the lab time zone (America/New_York). */
function labDay(offsetDays: number, hhmm: string): string {
  const now = new Date();
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const offset = /GMT([+-]\d+)/.exec(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).format(now))?.[1] ?? '-5';
  const sign = offset.startsWith('-') ? '-' : '+';
  const hh = String(Math.abs(Number(offset))).padStart(2, '0');
  const base = Date.parse(`${ymd}T00:00:00${sign}${hh}:00`);
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(base + offsetDays * 86400e3 + (h * 60 + m) * 60e3).toISOString();
}

const state: { triggerEventId?: string; assessmentId?: string; deviationId?: string } = {};
const HPLC3_VISIT = (oven40: number) => ({
  labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: labDay(-1, '10:00'),
  covers: [{ parameterKey: 'column_oven_temp', points: null }],
  results: [
    { parameterKey: 'column_oven_temp', point: 25, asFoundError: 0.2, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 40, asFoundError: oven40, asLeftError: 0.1 },
    { parameterKey: 'column_oven_temp', point: 60, asFoundError: 0.4, asLeftError: 0.1 },
  ],
});
type Assessment = { id?: string; summary: { affected: number; cleared: number }; byOwnerProject: { ownerId: string; projectKey: string; affected: string[] }[]; runs: { bookingId: string }[] };

const steps: [string, () => Promise<void>][] = [
  ['Engine on the SAMPLE-LAB scenario: 14 runs, 9 affected (4/3/2), 5 cleared; 2.2 °C gives 11', async () => {
    const a = assessImpact(input());
    expect(a.runs.length === 14, `expected 14 runs in the window, got ${a.runs.length}`);
    expect(a.summary.affected === 9 && a.summary.cleared === 5, `expected 9 affected / 5 cleared, got ${a.summary.affected} / ${a.summary.cleared}`);
    const per = a.byOwnerProject.filter((g) => g.affected.length).map((g) => `${g.ownerId}:${g.affected.length}`).join(',');
    expect(per === 'daniel:3,lukas:2,priya:4', `expected daniel:3,lukas:2,priya:4, got ${per}`);
    const a22 = assessImpact(input({ trigger: visit(2.2) }));
    expect(a22.summary.affected === 11, `expected 11 affected at 2.2 °C, got ${a22.summary.affected}`);
  }],
  ['Load the sample lab', async () => {
    await call('lab.loadSample', { labId: 'sample' });
  }],
  ['Board: BAL-2 overdue, CENT-1 locked, PLATE-1 due soon, HPLC-3 waiting for its result', async () => {
    const b = await call<{ instruments: { id: string; health: string }[] }>('board.list', { labId: 'sample' });
    const h = Object.fromEntries(b.instruments.map((i) => [i.id, i.health]));
    expect(b.instruments.length === 15, `expected 15 instruments, got ${b.instruments.length}`);
    expect(h['BAL-2'] === 'overdue' && h['CENT-1'] === 'locked' && h['PLATE-1'] === 'due_soon' && h['HPLC-3'] === 'pending_result', `health was ${JSON.stringify(h)}`);
  }],
  ['Booking BAL-2 is refused because its calibration is overdue', async () => {
    const e = await refused('bookings.create', { labId: 'sample', instrumentId: 'BAL-2', start: labDay(1, '09:00'), end: labDay(1, '10:00'), ownerId: 'priya', projectKey: 'STAB', methodId: null, samples: [], setPoints: {}, notes: '' });
    expect(e.code === 'overdue', `expected overdue, got ${e.code}`);
  }],
  ['Record HPLC-3 +1.4 °C: 14 runs, 9 affected, 5 cleared', async () => {
    const r = await call<{ event: { id: string }; assessment: Assessment | null }>('evidence.record', HPLC3_VISIT(1.4));
    expect(r.assessment, 'no assessment returned for a failing result');
    expect(r.assessment!.summary.affected === 9 && r.assessment!.summary.cleared === 5, `got ${r.assessment!.summary.affected} / ${r.assessment!.summary.cleared}`);
    state.triggerEventId = r.event.id;
    state.assessmentId = r.assessment!.id;
  }],
  ['Open the deviation: 3 owner issues, 1 JSM request, 1 Confluence report; a second advance creates nothing', async () => {
    if (!state.triggerEventId) throw new NotBuilt('waits for "Record HPLC-3" above');
    const d = await call<{ deviation: { id: string } }>('deviation.open', { labId: 'sample', triggerEventId: state.triggerEventId, assessmentId: state.assessmentId });
    state.deviationId = d.deviation.id;
    let done = false;
    for (let i = 0; i < 20 && !done; i++) done = (await call<{ done: boolean }>('deviation.advance', { labId: 'sample', deviationId: state.deviationId })).done;
    expect(done, 'artifacts were still pending after 20 advances');
    const c = atlassian.created();
    expect(c.issues === 3 && c.requests === 1 && c.pages === 1, `created ${JSON.stringify(c)}`);
    await call('deviation.advance', { labId: 'sample', deviationId: state.deviationId });
    const again = atlassian.created();
    expect(JSON.stringify(again) === JSON.stringify(c), `a second advance created more: ${JSON.stringify(again)}`);
  }],
  ['Booking HPLC-3 is refused: locked by the deviation', async () => {
    const e = await refused('bookings.create', { labId: 'sample', instrumentId: 'HPLC-3', start: labDay(2, '09:00'), end: labDay(2, '11:00'), ownerId: 'priya', projectKey: 'STAB', methodId: 'M-RPA-117', samples: [], setPoints: { column_oven_temp: 40 }, notes: '' });
    expect(e.code === 'locked', `expected locked, got ${e.code}`);
  }],
  ['Preview at 2.2 °C on the stored inputs gives 11 affected', async () => {
    const inputs = await call<Omit<Parameters<typeof assessImpact>[0], 'trigger'>>('impact.inputs', { labId: 'sample', instrumentId: 'HPLC-3', measuredAt: labDay(-1, '10:00') });
    const v = HPLC3_VISIT(2.2);
    const a = assessImpact({ ...inputs, trigger: { id: 'preview', labId: 'sample', instrumentId: 'HPLC-3', kind: 'calibration', measuredAt: v.measuredAt, outcome: 'fail', covers: v.covers, results: v.results } });
    expect(a.summary.affected === 11, `expected 11, got ${a.summary.affected}`);
  }],
  ['Dispositions on every affected run close the deviation', async () => {
    if (!state.deviationId) throw new NotBuilt('waits for "Open the deviation" above');
    const d = await call<{ runs: { bookingId: string; verdict: string; rowVersion: number }[]; rowVersion: number }>('deviation.get', { labId: 'sample', id: state.deviationId });
    for (const r of d.runs.filter((x) => x.verdict === 'affected')) {
      await call('deviation.dispose', { labId: 'sample', deviationId: state.deviationId, bookingId: r.bookingId, disposition: 'retest', justification: '', expectedVersion: r.rowVersion });
    }
    const fresh = await call<{ rowVersion: number }>('deviation.get', { labId: 'sample', id: state.deviationId });
    const closed = await call<{ status: string }>('deviation.close', { labId: 'sample', deviationId: state.deviationId, expectedVersion: fresh.rowVersion });
    expect(closed.status === 'closed', `deviation status ${closed.status}`);
  }],
  ['Rovo book-instrument books HPLC-1 for the chat user', async () => {
    const { instrumentStatus, bookInstrument } = await import('../src/rovo/actions');
    const identity = { principal: { accountId: ACCOUNT } };
    const query = { instrument: 'HPLC-1', start: labDay(1, '13:00'), durationMinutes: 120, lab: 'sample' };
    const availability = await instrumentStatus(query, identity);
    const slot = (availability.data as { nextFree?: { start: string } } | undefined)?.nextFree;
    if (!slot) throw new Failed('No available slot found: ' + availability.message);
    const r = await bookInstrument({ ...query, start: slot.start, method: 'M-RPA-117', project: 'STAB', confirmed: true }, identity);
    expect(r.ok, `refused: ${r.message}`);
    const booking = await store.getBooking('sample', (r.data as { bookingId: string }).bookingId);
    expect(booking?.source === 'rovo' && booking.createdByAccountId === ACCOUNT, 'booking was not attributed to the chat user');
  }],
];

async function main() {
  const results: { name: string; outcome: Outcome; detail?: string }[] = [];
  const quiet = console.error;
  console.error = () => {}; // resolver diagnostics stay out of the report; outcomes carry the reason
  for (const [name, run] of steps) {
    try {
      await run();
      results.push({ name, outcome: 'PASS' });
    } catch (e) {
      if (e instanceof NotBuilt) results.push({ name, outcome: 'NOT BUILT', detail: e.message });
      else results.push({ name, outcome: 'FAIL', detail: e instanceof Error ? e.message : String(e) });
    }
  }
  console.error = quiet;
  const width = Math.max(...results.map((r) => r.outcome.length));
  for (const r of results) console.log(`${r.outcome.padEnd(width)}  ${r.name}${r.detail ? `\n${' '.repeat(width + 2)}${r.detail}` : ''}`);
  const passed = results.filter((r) => r.outcome === 'PASS').length;
  console.log(`\n${passed} of ${results.length} judge steps pass.`);
  process.exit(passed === results.length ? 0 : 1);
}

void main();
