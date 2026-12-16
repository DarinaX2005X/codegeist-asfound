// Report builder on the SAMPLE-LAB scenario: storage format validity, content, closure version, trace.
import { STATUS_MACRO_KEY } from '../../src/domain/forge-keys';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessImpact } from '../../src/domain/impact';
import { buildClosureVersion, buildImpactReport, type ReportArtifact, type ReportDeviation, type ReportLab } from '../../src/report';
import { at, bookings, evidence, input, instrument, methods, visit } from '../domain/fixtures/hplc3';

/* A strict well-formedness check for storage format: balanced tags, quoted attributes, only the five XML entities. */
const VOID = new Set(['br', 'hr', 'ri:attachment', 'ri:user', 'ri:page']);
export function checkStorage(xml: string): { macros: string[]; tags: Record<string, number> } {
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(xml), 'unknown entity (only the five XML entities are allowed)');
  // eslint-disable-next-line no-control-regex
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xml), 'control character');
  const stack: string[] = [];
  const tags: Record<string, number> = {};
  const macros: string[] = [];
  const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const between = xml.slice(last, m.index);
    assert.ok(!between.includes('<'), `stray "<" near: ${between.slice(0, 60)}`);
    last = re.lastIndex;
    const [, close, name, attrs, self] = m;
    tags[name] = (tags[name] ?? 0) + 1;
    if (close) {
      assert.equal(stack.pop(), name, `closing ${name} does not match the open tag`);
    } else if (!self && !VOID.has(name)) {
      stack.push(name);
    }
    if (name === 'ac:structured-macro' && !close) macros.push(/ac:name="([^"]+)"/.exec(attrs)![1]);
  }
  assert.ok(!xml.slice(last).includes('<'), 'unparsed markup at the end');
  assert.deepEqual(stack, [], 'unclosed tags');
  return { macros, tags };
}

const people = [
  { id: 'priya', name: 'Priya Raman' }, { id: 'daniel', name: 'Daniel Reyes' }, { id: 'lukas', name: 'Lukas Hoffmann' },
  { id: 'maya', name: 'Maya Okafor' }, { id: 'aiko', name: 'Aiko Tanaka' },
];
const lab: ReportLab = {
  id: 'sample', name: 'Northgate Biologics', timeZone: 'America/New_York', isSample: true,
  instrument: {
    id: 'HPLC-3', name: 'HPLC-3', model: 'Agilent 1260 Infinity II LC', serial: 'DEAAB00123', location: 'Analytical lab 2',
    parameters: instrument.parameters,
    checks: [{ code: 'OVEN-WK', name: 'Weekly oven check' }, { code: 'SST', name: 'System suitability' }],
  },
  people,
  methods: methods.map((m) => ({ id: m.id, name: m.name, requirements: m.requirements })),
  evidence: [...evidence, visit(1.4)],
  bookings,
  accounts: { acc1: 'Jordan Ellis' },
};

const assessment = assessImpact(input());
const artifacts: ReportArtifact[] = [
  { kind: 'owner_issue', ownerId: 'priya', projectKey: 'STAB', status: 'created', externalKey: 'ASF-1', url: null, errorMessage: null },
  { kind: 'owner_issue', ownerId: 'daniel', projectKey: 'REL', status: 'created', externalKey: 'ASF-2', url: null, errorMessage: null },
  { kind: 'owner_issue', ownerId: 'lukas', projectKey: 'TT', status: 'created', externalKey: 'ASF-3', url: null, errorMessage: null },
  { kind: 'jsm_request', ownerId: null, projectKey: null, status: 'created', externalKey: 'ASFSD-1', url: null, errorMessage: null },
];
const dev = (over: Partial<ReportDeviation> = {}): ReportDeviation => ({
  id: 'd1', number: 'DEV-002', instrumentId: 'HPLC-3', status: 'open', openedBy: 'acc1', openedAt: at(0, '09:00'), closedAt: null, closedBy: null,
  runs: assessment.runs.map((r) => ({ bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey, disposition: null, justification: '', decidedBy: null, decidedAt: null, rowVersion: 1 })),
  ...over,
});

const text = (xml: string) => xml.replace(/<[^>]+>/g, ' ').replace(/[ \t\n\r]+/g, ' ');

test('storage is well-formed and uses only the macros the design allows', () => {
  const out = buildImpactReport(dev(), assessment, artifacts, lab);
  const { macros, tags } = checkStorage(out.storage);
  checkStorage(out.storageWithoutTrace);
  assert.deepEqual([...new Set(macros)].sort(), ['info', 'jira', 'status']);
  assert.equal(macros.filter((m) => m === 'status').length, 1, 'one status macro, for the deviation only');
  assert.equal(macros.filter((m) => m === 'jira').length, 4, 'three owner issues and the service request');
  assert.ok(tags['h2'] >= 8 && !tags['h1'] && !tags['h3']);
  assert.ok(tags['table'] >= 6);
  assert.match(out.title, /^DEV-002 HPLC-3 impact assessment \(column oven temperature \+1\.4 °C\)$/);
});

test('the report says what happened: window, evidence used and ignored, counts', () => {
  const t = text(buildImpactReport(dev(), assessment, artifacts, lab).storage);
  assert.match(t, /Column oven temperature read \+1\.4 °C at 40 °C, outside the instrument limit ±1\.0 °C/);
  assert.match(t, /5 Dec 2026, 11:30, the weekly oven check \(OVEN-WK\), the last evidence that column oven temperature was good at 40 °C/);
  assert.match(t, /SST \(system suitability\) passed 8 times in this period but does not measure column oven temperature/);
  assert.match(t, /14 runs were examined[^.]*9 affected and 5 cleared/);
  assert.match(t, /Priya Raman/);
  assert.match(t, /Yes, at 40 °C only/);
  assert.match(t, /Not accepted: does not measure column oven temperature/);
  assert.match(t, /This report was made from the sample lab/);
});

test('every run in the window is on the page once, with its reason; cancelled and later runs are not', () => {
  const xml = buildImpactReport(dev(), assessment, artifacts, lab).storage;
  for (const r of assessment.runs) assert.equal((xml.match(new RegExp(`<strong>${r.bookingId}</strong>`, 'g')) ?? []).length, 1, r.bookingId);
  assert.ok(!xml.includes('<strong>R00</strong>') && !xml.includes('<strong>R15</strong>'));
  const t = text(xml);
  assert.match(t, /Set point 40 °C reads \+1\.4 °C, which exceeds the method tolerance ±1\.0 °C/); // R01
  assert.match(t, /Set point 25 °C reads \+0\.2 °C, inside the method tolerance ±2\.0 °C/); // R02
  assert.match(t, /Method tolerance ±2\.0 °C is wider than the \+1\.4 °C error/); // R03
  assert.match(t, /The method does not use column oven temperature/); // R05
  assert.match(t, /The set point was not recorded, so the largest error across the calibrated points \(\+1\.4 °C\) applies/); // R13
  assert.match(xml, /<strong>Affected<\/strong>/);
  assert.equal((xml.match(/<strong>Affected<\/strong>/g) ?? []).length, 9);
  assert.match(t, /Runs cleared \(5\)/);
  assert.match(t, /ISO\/IEC 17025 7\.10\.2/);
});

test('owners: one Jira macro per owner and project with their run ids', () => {
  const xml = buildImpactReport(dev(), assessment, artifacts, lab).storage;
  assert.match(xml, /<ac:parameter ac:name="key">ASF-1<\/ac:parameter>/);
  const t = text(xml);
  assert.match(t, /Priya Raman STAB .* 4 R01, R04, R08, R12/);
  assert.match(t, /Daniel Reyes REL .* 3 R06, R09, R14/);
  assert.match(t, /Lukas Hoffmann TT .* 2 R11, R13/);
});

test('the trace is an attachment; without it the page is the same and complete', () => {
  const out = buildImpactReport(dev(), assessment, artifacts, lab);
  assert.equal(out.attachments.length, 1);
  assert.equal(out.attachments[0].filename, 'hplc-3-dev-002-trace.svg');
  assert.match(out.storage, /<ri:attachment ri:filename="hplc-3-dev-002-trace.svg" \/>/);
  assert.ok(!out.storageWithoutTrace.includes('ri:attachment'));
  assert.equal(out.storage.replace(/<p><ac:image.*?<\/ac:image><\/p>/s, ''), out.storageWithoutTrace);
  const svg = out.attachments[0].data;
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  checkStorage(svg.replace(/<title[^>]*>.*?<\/title>/, '')); // same strictness: an XML document
  assert.equal((svg.match(/data-verdict="affected"/g) ?? []).length, 9);
  assert.equal((svg.match(/data-verdict="cleared"/g) ?? []).length, 4); // R05 draws as a dashed tick (method does not use the oven)
  assert.match(svg, /Last good: weekly oven check \(OVEN-WK\)|Last good: weekly oven check/);
  assert.ok(!/var\(--/.test(svg), 'literal colours only');
});

test('both points failing: each point has its own window, 60 °C reaches back to the calibration', () => {
  const a = assessImpact(input({ trigger: visit(1.4, 1.2) }));
  const d = dev({ runs: a.runs.map((r) => ({ bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey, disposition: null, justification: '', decidedBy: null, decidedAt: null, rowVersion: 1 })) });
  const out = buildImpactReport(d, a, artifacts, { ...lab, evidence: [...evidence, visit(1.4, 1.2)] });
  checkStorage(out.storage);
  const t = text(out.storage);
  assert.match(t, /each point has its own window/);
  assert.match(t, /60 °C :? from \d+ Jun 2026, \d\d:\d\d, the calibration/); // T-183
  assert.match(t, /40 °C :? from 5 Dec 2026, 11:30, the weekly oven check/);
  assert.match(out.attachments[0].data, /Window per calibrated point/);
  assert.match(out.title, /\+1\.4/);
});

test('closure version: CLOSED, dispositions with escaped justification, closing record', () => {
  const affected = assessment.runs.filter((r) => r.verdict === 'affected');
  const decided = dev({
    status: 'closed', closedAt: at(3, '15:00'), closedBy: 'acc1',
    runs: assessment.runs.map((r) => {
      const i = affected.findIndex((x) => x.bookingId === r.bookingId);
      const disposition = i < 0 ? null : i < 3 ? ('accept' as const) : i < 5 ? ('retest' as const) : ('discard' as const);
      return { bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey, disposition, justification: disposition === 'accept' ? 'Tolerance <±2.0 °C> & shelf 3 error, "see note"' : '', decidedBy: i < 0 ? null : 'acc1', decidedAt: i < 0 ? null : at(2, '10:00'), rowVersion: 2 };
    }),
  });
  const open = buildImpactReport(dev(), assessment, artifacts, lab);
  const closed = buildClosureVersion(decided, assessment, artifacts, lab);
  checkStorage(closed.storage);
  assert.equal(closed.title, open.title, 'same page, new version');
  assert.match(closed.storage, /ac:name="title">CLOSED</);
  assert.match(closed.storage, /ac:name="colour">Green</);
  assert.match(open.storage, /ac:name="title">OPEN</);
  assert.ok(closed.storage.includes('Tolerance &lt;±2.0 °C&gt; &amp; shelf 3 error, &quot;see note&quot;'));
  const t = text(closed.storage);
  assert.match(t, /Closed on 17 Dec 2026, 15:00 by Jordan Ellis\. All 9 affected runs have a disposition: 2 retest, 3 accept, 4 discard/);
  assert.match(t, /Decided so far: 0 of 9|Decided by/);
  assert.match(text(open.storage), /Decided so far: 0 of 9/);
});

test('failed or missing artifacts are said honestly, never an empty macro', () => {
  const out = buildImpactReport(dev(), assessment, [{ kind: 'owner_issue', ownerId: 'priya', projectKey: 'STAB', status: 'failed', externalKey: null, url: null, errorMessage: 'x' }], lab);
  checkStorage(out.storage);
  assert.ok(!/ac:name="key"><\/ac:parameter>/.test(out.storage));
  const t = text(out.storage);
  assert.match(t, /Issue could not be created yet/);
  assert.match(t, /Issue not created/);
  assert.match(t, /No service request was created/);
});

test('no earlier evidence: the window opens at the first booking and says so', () => {
  const a = assessImpact(input({ evidence: [], trigger: visit(1.4) }));
  const out = buildImpactReport(dev(), a, artifacts, { ...lab, evidence: [visit(1.4)] });
  checkStorage(out.storage);
  assert.match(text(out.storage), /no earlier evidence that it was good is on record/);
  checkStorage(out.attachments[0].data);
});

test('the same input gives the same bytes', () => {
  assert.equal(buildImpactReport(dev(), assessment, artifacts, lab).storage, buildImpactReport(dev(), assessment, artifacts, lab).storage);
});

test('a macro reference embeds the live status block with the deviation id', () => {
  const out = buildImpactReport(dev(), assessment, artifacts, { ...lab, macro: { extensionId: `app/env/static/${STATUS_MACRO_KEY}` } });
  checkStorage(out.storage);
  assert.match(out.storage, /<ac:adf-extension>/);
  assert.match(out.storage, />d1</);
});

test('user data is escaped in every section: labels, check names, people, methods, justifications, samples', () => {
  const evil = '<ac:structured-macro ac:name="html">]]><script>alert(1)</script>';
  const par = instrument.parameters.map((q) => (q.key === 'column_oven_temp' ? { ...q, label: evil } : q));
  const a = assessImpact(input({ instrument: { ...instrument, parameters: par } }));
  const ev = lab.evidence!.map((x) => (x.checkCode === 'OVEN-WK' ? { ...x, checkCode: `OVEN-WK${evil}` } : x));
  const a2 = assessImpact(input({ instrument: { ...instrument, parameters: par }, evidence: ev.filter((x) => x.id !== 'cal-1') }));
  void a;
  const d: ReportDeviation = dev({
    status: 'closed', closedAt: at(3, '15:00'), closedBy: 'acc1',
    runs: a2.runs.map((r) => ({ bookingId: r.bookingId, verdict: r.verdict, reasons: r.reasons, ownerId: r.ownerId, projectKey: r.projectKey, disposition: r.verdict === 'affected' ? ('accept' as const) : null, justification: evil, decidedBy: 'acc1', decidedAt: at(2, '10:00'), rowVersion: 2 })),
  });
  const evilLab: ReportLab = {
    ...lab,
    instrument: { ...lab.instrument, name: evil, model: evil, serial: evil, location: evil, parameters: par, checks: [{ code: `OVEN-WK${evil}`, name: evil }, { code: 'SST', name: evil }] },
    people: people.map((q) => ({ ...q, name: evil })),
    methods: lab.methods!.map((m) => ({ ...m, name: evil })),
    evidence: ev,
    accounts: { acc1: evil },
  };
  const arts: ReportArtifact[] = [{ ...artifacts[0], externalKey: evil }, { ...artifacts[3], externalKey: evil }];
  for (const build of [buildImpactReport, buildClosureVersion]) {
    const out = build(d, a2, arts, evilLab);
    for (const xml of [out.storage, out.storageWithoutTrace]) {
      checkStorage(xml); // well-formed, so no injected tag survived
      assert.ok(!xml.includes('<script'), 'script tag');
      assert.ok(!xml.includes(']]>'), 'CDATA terminator');
      assert.ok(!xml.includes('ac:name="html"'), 'injected macro');
      assert.deepEqual([...new Set(checkStorage(xml).macros)].sort(), ['info', 'jira', 'status']);
    }
    checkStorage(out.attachments[0].data);
    assert.ok(!out.attachments[0].data.includes('<script'));
    assert.ok(out.title.length < 255);
  }
});

test('reference chain: levels, questioned results and the questioned instrument\'s runs are on the page', () => {
  const lvAssessment = {
    ...assessment, instrumentId: 'BAL-1', failures: [{ parameterKey: 'mass', label: 'Accuracy at 10 g', unit: 'mg', acceptanceLimit: 0.1, failingPoints: [], windowStart: at(-37, '07:50'), windowEnd: at(0, '09:20'), adjusted: false, ignoredEvidence: [] }],
    runs: [
      { bookingId: 'BW10', ownerId: 'aiko', projectKey: 'PD', methodId: 'M-POT-204', samples: ['PD204-PC-U09-S01'], start: at(-19, '10:00'), end: at(-19, '10:30'), verdict: 'affected' as const, reasons: [{ code: 'exceeds_tolerance' as const, parameterKey: 'mass', unit: 'mg', setPoint: 2000, error: 0.38, pointFailed: true, tolerance: 0.2 }] },
      { bookingId: 'BW06', ownerId: 'maya', projectKey: 'PD', methodId: 'M-HCP-204', samples: ['x'], start: at(-35, '10:00'), end: at(-35, '10:30'), verdict: 'cleared' as const, reasons: [{ code: 'within_tolerance' as const, parameterKey: 'mass', unit: 'mg', setPoint: 5000, error: 0.38, pointFailed: true, tolerance: 1.0 }] },
    ],
    summary: { affected: 1, cleared: 1, owners: ['aiko'], projects: ['PD'], samples: [] },
  };
  const chain = {
    version: 'chain/1' as const, truncated: false,
    totals: { examined: 16, affected: 10, cleared: 6, locked: ['BAL-1'] },
    levels: [
      { depth: 0, instrumentId: 'HPLC-3', instrumentName: 'HPLC-3', questionedBy: null, status: 'root' as const, bound: [], questioned: [], window: { start: assessment.windowStart, end: assessment.windowEnd }, startEvidenceId: null, closingEvidence: null, assessment, lock: true, note: 'The failed item.' },
      { depth: 1, instrumentId: 'BAL-1', instrumentName: 'BAL-1', questionedBy: 'W-010', status: 'window_open' as const, bound: [], window: { start: at(-37, '07:50'), end: at(0, '09:20') }, startEvidenceId: null, closingEvidence: null, assessment: lvAssessment, lock: true, note: 'Bound 0.38 mg cannot be shown good at 10 g; window open and BAL-1 locked.',
        questioned: [{ evidenceId: 'EV-1', instrumentId: 'BAL-1', kind: 'check' as const, checkCode: 'BAL-DAILY', measuredAt: at(-2, '07:50'), referenceId: 'W-010', parameterKey: 'mass', point: 10000, unit: 'mg', reading: 0.12, addedBound: 0.18, reevaluated: 0.3, limit: 0.2, valid: false }] },
    ],
  };
  const out = buildImpactReport(dev(), { ...assessment, chain }, artifacts, lab);
  checkStorage(out.storage);
  const t = text(out.storage);
  assert.match(t, /Reference chain/);
  assert.match(t, /Window open, locked/);
  assert.match(t, /Bound 0\.38 mg cannot be shown good/);
  assert.match(t, /Rejected/);
  assert.match(t, /BW10 BAL-1/); // chain run carries its instrument
  assert.match(t, /Runs affected \(10\)/); // 9 on HPLC-3 + BW10
  assert.match(t, /Aiko Tanaka PD/);
});
