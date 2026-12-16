// The impact assessment report a QA lead files, as Confluence storage format. Built only from the stored assessment, the
// deviation record and the instrument's evidence (never from UI state). Look: DESIGN.md, "Confluence pages".
//   info panel in plain words, the deviation's own status macro once, one table per question, h2 headings in sentence case,
//   the verdict as a bold word (no status lozenge per run), the evidence trace as an SVG attachment.
// Escaping: every helper from ./xml escapes plain strings. Labels, check codes, names, justifications and sample ids are
// user data (CSV import, forms), so they are only ever passed as plain strings; markup comes from `x`/`p`/`strong`/`table`.
import type { EvidenceEvent, ParameterFailure, Reason, RunVerdict } from '../domain/impact';
import type { ChainResult, ChainLevelStatus } from '../domain/chain';
import type { Disposition } from '../domain/types';
import { clock, date, dateTime, dec, ms, plain, plainU, plural, plusMinusU, signed, signedU, span, THIN, withUnit as withU } from './format';
import { paramInfo, reasonSentence, type ParamInfo } from './text';
import { renderTrace } from './trace';
import type { ReportArtifact, ReportAssessment, ReportAttachment, ReportDeviation, ReportLab, ReportOutput } from './types';
import { adfExtension, attachmentImage, br, em, h2, info, jiraIssue, join, p, render, status, strong, table, ul, x, type Column, type Part, type Raw } from './xml';

const dispositionWord: Record<Disposition, string> = { retest: 'Retest', accept: 'Accept', discard: 'Discard' };

export class ReportError extends Error {
  code: 'no_failure' | 'wrong_instrument';
  constructor(code: ReportError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

interface Env {
  dev: ReportDeviation;
  a: ReportAssessment;
  artifacts: ReportArtifact[];
  lab: ReportLab;
  tz: string;
  closure: boolean;
  param: (key: string) => ParamInfo;
  /** The reference chain when the failed item is a standard or a calibrating instrument; null otherwise. */
  chain: ChainResult | null;
  /** Every run under assessment: the failed item's own and, with a chain, those of each questioned instrument. */
  runs: RunRef[];
}

interface RunRef {
  r: RunVerdict;
  instrumentName: string;
  paramOf: (key: string) => ParamInfo;
}

function makeEnv(dev: ReportDeviation, a: ReportAssessment, artifacts: ReportArtifact[], lab: ReportLab, closure: boolean): Env {
  if (a.failures.length === 0) throw new ReportError('no_failure', 'The assessment has no failing parameter, so there is nothing to report.');
  if (a.instrumentId !== lab.instrument.id) throw new ReportError('wrong_instrument', 'The assessment belongs to another instrument.');
  const byKey = new Map(lab.instrument.parameters.map((q) => [q.key, q]));
  const param = (key: string) => {
    const f = a.failures.find((q) => q.parameterKey === key);
    return paramInfo(byKey.get(key), f?.unit ?? '');
  };
  const chain = a.chain && a.chain.levels.length > 1 ? a.chain : null;
  const runs: RunRef[] = a.runs.map((r) => ({ r, instrumentName: lab.instrument.name, paramOf: param }));
  if (chain) {
    for (const lv of chain.levels) {
      if (lv.depth === 0 || !lv.assessment) continue;
      const fails = lv.assessment.failures;
      const paramOf = (key: string): ParamInfo => {
        const f = fails.find((q) => q.parameterKey === key);
        return { label: f?.label ?? 'the parameter', unit: f?.unit ?? '', pointUnit: f?.unit ?? '', decimals: 1 };
      };
      for (const r of lv.assessment.runs) runs.push({ r, instrumentName: lv.instrumentName, paramOf });
    }
  }
  return { dev, a, artifacts, lab, tz: lab.timeZone, closure, param, chain, runs };
}

const personName = (e: Env, id: string): string => e.lab.people?.find((q) => q.id === id)?.name ?? id;
const accountName = (e: Env, id: string | null): string | null => {
  if (!id) return null;
  return e.lab.accounts?.[id] ?? e.lab.people?.find((q) => q.accountId === id)?.name ?? null;
};
const checkName = (e: Env, code: string | null): string | null => (code ? (e.lab.instrument.checks?.find((c) => c.code === code)?.name ?? null) : null);
const lowerFirst = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const evidenceById = (e: Env, id: string | null): (EvidenceEvent & { certificateRef?: string }) | undefined => (id ? e.lab.evidence?.find((q) => q.id === id) : undefined);
const trigger = (e: Env) => evidenceById(e, e.a.triggerEventId);
const sentence = (...parts: Part[]): Raw => p(...parts);

/** "weekly oven check (OVEN-WK)", "calibration". Plain text. */
function evidenceName(e: Env, kind: 'calibration' | 'check' | null, code: string | null): string {
  if (kind === 'calibration' || (!code && !kind)) return 'calibration';
  const n = checkName(e, code);
  if (code && n) return `${lowerFirst(n)} (${code})`;
  return code ? `${code} check` : 'check';
}

const unitHeader = (e: Env) => e.a.failures.length === 1 && !e.chain;

/* ---------- title and file names (plain text; the caller sets the page title through the API) ---------- */

export function reportTitle(dev: ReportDeviation, a: ReportAssessment, lab: ReportLab): string {
  const f = a.failures[0];
  const worst = f.failingPoints.reduce<number | null>((m, w) => (w.error !== null && (m === null || Math.abs(w.error) > Math.abs(m)) ? w.error : m), null);
  const what = `${f.label.toLowerCase()}${worst === null ? ' failed' : ` ${signed(worst)}${THIN}${f.unit}`}`;
  const more = a.failures.length > 1 ? ` and ${a.failures.length - 1} more` : '';
  return `${dev.number} ${lab.instrument.name} impact assessment (${what}${more})`.replace(/[\u0000-\u001F]/g, ' ').slice(0, 250);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function traceFilenames(dev: ReportDeviation, a: ReportAssessment, lab: ReportLab): string[] {
  const base = `${slug(lab.instrument.id)}-${slug(dev.number)}-trace`;
  return a.failures.map((f, i) => (i === 0 ? `${base}.svg` : `${base}-${slug(f.parameterKey)}.svg`));
}

/* ---------- the summary panel ---------- */

function failedValues(e: Env, f: ParameterFailure): string {
  const pi = e.param(f.parameterKey);
  const vals = f.failingPoints.map((w) => {
    const at = w.point === null ? '' : ` at ${plainU(w.point, pi.pointUnit)}`;
    return w.error === null ? `failed${at} without a recorded value` : `${signedU(w.error, f.unit)}${at}`;
  });
  const joined = vals.length <= 2 ? vals.join(' and ') : `${vals.slice(0, -1).join(', ')} and ${vals[vals.length - 1]}`;
  const limit = `the instrument limit ${plusMinusU(f.acceptanceLimit, f.unit)}`;
  return f.failingPoints.every((w) => w.error === null)
    ? `${f.label} ${vals.join(' and ')}, so every covered point is treated as failed (${limit})`
    : `${f.label} read ${joined}, outside ${limit}`;
}

function startPhrase(e: Env, f: ParameterFailure, w: ParameterFailure['failingPoints'][number]): string {
  if (!w.start) return 'the first booking on the instrument, because no earlier evidence that it was good is on record';
  const pi = e.param(f.parameterKey);
  const at = w.point === null ? '' : ` at ${plainU(w.point, pi.pointUnit)}`;
  return `${dateTime(w.start, e.tz)}, the ${evidenceName(e, w.startEvidenceKind, w.startCheckCode)}, the last evidence that ${lowerFirst(f.label)} was good${at}`;
}

function endPhrase(e: Env, f: ParameterFailure): string {
  const kind = trigger(e)?.kind === 'check' ? 'check' : 'calibration';
  if (f.adjusted) {
    return `${dateTime(f.windowEnd, e.tz)}, when the failed ${kind} was measured. That visit adjusted the instrument back within limits, so later runs used the adjusted instrument`;
  }
  return `${dateTime(f.windowEnd, e.tz)}, when the instrument was locked, because the failing point was not adjusted back within limits`;
}

function windowParagraph(e: Env, f: ParameterFailure): Raw {
  const starts = new Set(f.failingPoints.map((w) => w.start));
  if (starts.size <= 1 || f.failingPoints.length === 1) {
    const w = f.failingPoints[0];
    return sentence(strong(f.label), `: the suspect window starts ${startPhrase(e, f, w)}. It ends ${endPhrase(e, f)}. Length: ${span(w.start ?? f.windowStart ?? f.windowEnd, f.windowEnd)}.`);
  }
  const items = [...f.failingPoints]
    .sort((q, r) => (q.point ?? 0) - (r.point ?? 0))
    .map((w) => x`${strong(w.point === null ? 'Point' : plainU(w.point, e.param(f.parameterKey).pointUnit))}: from ${startPhrase(e, f, w)}, ${span(w.start ?? f.windowEnd, w.end)}.`);
  return x`${sentence(strong(f.label), ` failed at more than one point, and each point has its own window, because the evidence that covers one point does not cover the others. All windows end ${endPhrase(e, f)}.`)}${ul(items)}`;
}

function ignoredParagraph(e: Env, f: ParameterFailure): Raw | null {
  const groups = new Map<string, number>();
  for (const q of f.ignoredEvidence) groups.set(q.checkCode ?? 'calibration or check', (groups.get(q.checkCode ?? 'calibration or check') ?? 0) + 1);
  if (groups.size === 0) return null;
  const parts = [...groups.entries()].map(([code, n]) => {
    const nm = checkName(e, code === 'calibration or check' ? null : code);
    return `${code}${nm ? ` (${lowerFirst(nm)})` : ''} passed ${n === 1 ? 'once' : `${n} times`} in this period but does not measure ${lowerFirst(f.label)}`;
  });
  return sentence(`${parts.join('; ')}, so it was not accepted as evidence and could not start the window.`);
}

const affectedRuns = (e: Env) => e.runs.filter((q) => q.r.verdict === 'affected');
const clearedRuns = (e: Env) => e.runs.filter((q) => q.r.verdict === 'cleared');

function outcomeParagraph(e: Env): Raw {
  const aff = affectedRuns(e);
  const cl = clearedRuns(e);
  const total = aff.length + cl.length;
  if (total === 0) return sentence('No booked run falls inside the suspect window, so no past run is affected.');
  const owners = new Set(aff.map((q) => q.r.ownerId));
  const projects = new Set(aff.map((q) => q.r.projectKey));
  const up = e.a.upcomingBookingIds.length;
  return sentence(
    `${plural(total, 'run')} ${total === 1 ? 'was' : 'were'} examined against the tolerance of the method each used: `,
    strong(`${aff.length} affected`),
    ' and ',
    strong(`${cl.length} cleared`),
    '. ',
    aff.length > 0 ? `The affected runs belong to ${plural(owners.size, 'owner')} in ${plural(projects.size, 'project')}. ` : '',
    up ? `The instrument was locked when the deviation opened and ${plural(up, 'upcoming booking')} ${up === 1 ? 'was' : 'were'} displaced.` : 'The instrument was locked when the deviation opened.',
  );
}

function chainParagraph(e: Env): Raw | null {
  if (!e.chain) return null;
  const { levels, totals } = e.chain;
  const locked = totals.locked.length;
  return sentence(
    `${e.lab.instrument.name} is a reference for other items, so the failure runs down a chain of ${plural(levels.length, 'level')}: each questioned item has its own window and its own runs (section Reference chain). `,
    `Across the chain ${plural(totals.examined, 'run')} ${totals.examined === 1 ? 'was' : 'were'} examined, ${totals.affected} affected and ${totals.cleared} cleared${locked ? `, and ${plural(locked, 'item')} ${locked === 1 ? 'was' : 'were'} locked` : ''}.`,
  );
}

function summaryPanel(e: Env): Raw {
  const { instrument } = e.lab;
  const t = trigger(e);
  const header = [instrument.model, instrument.serial ? `serial ${instrument.serial}` : '', instrument.location].filter(Boolean).join(', ');
  const failedWhat = t?.kind === 'check' ? `check ${t.checkCode ?? ''}`.trim() : 'its calibration';
  const parts: Part[] = [
    sentence(
      strong(instrument.name),
      header ? ` (${header})` : '',
      ` failed ${failedWhat} as found on ${date(t ? t.measuredAt : e.a.windowEnd, e.tz)}`,
      t?.certificateRef ? `, certificate ${t.certificateRef}` : '',
      `. ${e.a.failures.map((f) => `${failedValues(e, f)}.`).join(' ')}`,
    ),
  ];
  for (const f of e.a.failures) parts.push(windowParagraph(e, f));
  for (const f of e.a.failures) {
    const ig = ignoredParagraph(e, f);
    if (ig) parts.push(ig);
  }
  parts.push(outcomeParagraph(e));
  const cp = chainParagraph(e);
  if (cp) parts.push(cp);
  if (e.lab.isSample) parts.push(sentence(em('This report was made from the sample lab. The people, runs and samples in it are invented.')));
  return info(parts);
}

/* ---------- tables ---------- */

const numCell = (v: number | null | undefined): string => (typeof v === 'number' ? signed(v) : '');

function failedResultTable(e: Env): Raw {
  const t = trigger(e);
  const cols: Column[] = [
    { label: 'Parameter (error unit)' },
    { label: 'Calibrated point' },
    { label: 'As found', align: 'right' },
    { label: 'As left', align: 'right' },
    { label: 'Instrument limit ±', align: 'right' },
    { label: 'Result' },
  ];
  const rows: Part[][] = [];
  if (t && t.results.length) {
    for (const r of t.results) {
      const par = e.lab.instrument.parameters.find((q) => q.key === r.parameterKey);
      const pi = e.param(r.parameterKey);
      const limit = par?.acceptanceLimit;
      const out = typeof r.asFoundError === 'number' && limit !== undefined && Math.abs(r.asFoundError) > limit + 1e-9;
      const unit = par?.unit ?? pi.unit;
      rows.push([
        `${pi.label}${unit ? ` (${unit})` : ''}`,
        r.point === null ? '' : plainU(r.point, pi.pointUnit),
        numCell(r.asFoundError),
        numCell(r.asLeftError),
        limit === undefined ? '' : dec(limit),
        typeof r.asFoundError === 'number' ? (out ? strong('Out of tolerance') : 'Within limit') : 'No value recorded',
      ]);
    }
  } else {
    for (const f of e.a.failures) {
      for (const w of f.failingPoints) {
        rows.push([`${f.label} (${f.unit})`, w.point === null ? '' : plainU(w.point, e.param(f.parameterKey).pointUnit), numCell(w.error), '', dec(f.acceptanceLimit), strong('Out of tolerance')]);
      }
    }
  }
  return table(cols, rows);
}

function windowTable(e: Env): Raw {
  const cols: Column[] = [
    { label: 'Parameter' },
    { label: 'Point' },
    { label: 'Found', align: 'right' },
    { label: 'Window starts' },
    { label: 'Evidence that starts it' },
    { label: 'Window ends' },
    { label: 'Length', align: 'right' },
  ];
  const rows: Part[][] = [];
  for (const f of e.a.failures) {
    const pi = e.param(f.parameterKey);
    for (const w of [...f.failingPoints].sort((q, r) => (q.point ?? 0) - (r.point ?? 0))) {
      rows.push([
        f.label,
        w.point === null ? '' : plainU(w.point, pi.pointUnit),
        w.error === null ? '' : signedU(w.error, f.unit),
        w.start ? dateTime(w.start, e.tz) : 'First booking',
        w.start ? evidenceName(e, w.startEvidenceKind, w.startCheckCode) : 'None on record',
        dateTime(w.end, e.tz),
        span(w.start ?? f.windowStart ?? w.end, w.end),
      ]);
    }
  }
  return table(cols, rows);
}

function coverageText(ev: EvidenceEvent, f: ParameterFailure, e: Env): string {
  const c = ev.covers.find((q) => q.parameterKey === f.parameterKey);
  if (!c) return 'No';
  const pi = e.param(f.parameterKey);
  if (c.points === null) return 'Yes, every point';
  const pts = c.points.map((q) => plain(q));
  return `Yes, at ${pts.length > 1 ? `${pts.slice(0, -1).join(', ')} and ${pts[pts.length - 1]}` : pts[0]}${THIN}${pi.pointUnit} only`;
}

function evidenceResultText(ev: EvidenceEvent, f: ParameterFailure, e: Env): string {
  const pi = e.param(f.parameterKey);
  const rs = ev.results.filter((r) => r.parameterKey === f.parameterKey && typeof r.asFoundError === 'number');
  const head = ev.outcome === 'pass' ? 'Pass' : 'Fail';
  if (!rs.length) return head;
  return `${head}: ${rs.map((r) => `${signedU(r.asFoundError as number, f.unit)}${r.point === null ? '' : ` at ${plainU(r.point, pi.pointUnit)}`}`).join(', ')}`;
}

function evidenceTable(e: Env): Raw {
  const cols: Column[] = [{ label: 'When' }, { label: 'Evidence' }, { label: 'Measures the failed parameter' }, { label: 'Result' }, { label: 'Effect on the window' }];
  const rows: { at: number; cells: Part[] }[] = [];
  for (const f of e.a.failures) {
    const pi = e.param(f.parameterKey);
    const seen = new Set<string>();
    for (const w of f.failingPoints) {
      if (!w.start) continue;
      const key = `${w.startEvidenceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ev = evidenceById(e, w.startEvidenceId);
      const pts = f.failingPoints.filter((q) => q.startEvidenceId === w.startEvidenceId).map((q) => q.point);
      const effect = `Starts the window${pts.length && pts[0] !== null ? ` at ${pts.map((q) => plain(q as number)).join(' and ')}${THIN}${pi.pointUnit}` : ''}`;
      rows.push({
        at: ms(w.start),
        cells: [dateTime(w.start, e.tz), evidenceName(e, w.startEvidenceKind, w.startCheckCode), ev ? coverageText(ev, f, e) : 'Yes', ev ? evidenceResultText(ev, f, e) : 'Pass', effect],
      });
    }
    const groups = new Map<string, { n: number; first: string; last: string }>();
    for (const q of f.ignoredEvidence) {
      const k = q.checkCode ?? 'other';
      const g = groups.get(k);
      if (!g) groups.set(k, { n: 1, first: q.measuredAt, last: q.measuredAt });
      else {
        g.n += 1;
        if (ms(q.measuredAt) < ms(g.first)) g.first = q.measuredAt;
        if (ms(q.measuredAt) > ms(g.last)) g.last = q.measuredAt;
      }
    }
    for (const [code, g] of groups) {
      const nm = checkName(e, code === 'other' ? null : code);
      rows.push({
        at: ms(g.first),
        cells: [
          g.n === 1 ? dateTime(g.first, e.tz) : `${dateTime(g.first, e.tz)} to ${dateTime(g.last, e.tz)} (${g.n} checks)`,
          code === 'other' ? 'Earlier checks' : `${code}${nm ? `, ${lowerFirst(nm)}` : ''}`,
          'No',
          'Pass',
          `Not accepted: does not measure ${lowerFirst(f.label)}. It never starts the window.`,
        ],
      });
    }
  }
  const t = trigger(e);
  rows.push({
    at: ms(t?.measuredAt ?? e.a.windowEnd),
    cells: [dateTime(t?.measuredAt ?? e.a.windowEnd, e.tz), t ? (t.kind === 'check' ? (t.checkCode ?? 'Check') : 'Calibration, as found') : 'Failed result', 'Yes', strong('Fail'), 'Ends the window'],
  });
  rows.sort((q, r) => q.at - r.at);
  return table(cols, rows.map((r) => r.cells));
}

function runRow(e: Env, ref: RunRef): Part[] {
  const { r } = ref;
  const multi = e.a.failures.length > 1 || r.reasons.length > 1;
  const inHeader = unitHeader(e);
  const lines = (f: (q: Reason, pi: ParamInfo) => string): Raw =>
    join(
      r.reasons.map((q) => {
        const pi = ref.paramOf(q.parameterKey);
        const text = f(q, pi);
        return multi ? `${lowerFirst(pi.label)}: ${text}` : text;
      }),
      br,
    );
  const sameDay = date(r.start, e.tz) === date(r.end, e.tz);
  const when = `${dateTime(r.start, e.tz)} to ${sameDay ? clock(r.end, e.tz) : dateTime(r.end, e.tz)}`;
  return [
    join([strong(r.bookingId), ...(e.chain ? [ref.instrumentName] : []), when], br),
    join([personName(e, r.ownerId), r.projectKey], br),
    r.methodId ?? 'none recorded',
    lines((q, pi) => (q.setPoint === null || q.setPoint === undefined ? 'not recorded' : inHeader ? plain(q.setPoint) : plainU(q.setPoint, pi.pointUnit))),
    lines((q) => (q.code === 'not_used_by_method' ? 'not used' : q.tolerance === undefined ? '' : inHeader ? dec(q.tolerance) : plusMinusU(q.tolerance, q.unit))),
    lines((q) => (q.error === undefined ? '' : inHeader ? signed(q.error) : signedU(q.error, q.unit))),
    r.verdict === 'affected' ? strong('Affected') : 'Cleared',
    lines((q, pi) => reasonSentence(q, pi)),
    r.samples.join(', '),
  ];
}

function runColumns(e: Env): Column[] {
  const pi = e.param(e.a.failures[0].parameterKey);
  const inH = unitHeader(e);
  return [
    { label: e.chain ? 'Run, instrument, date and time' : 'Run, date and time' },
    { label: 'Owner and project' },
    { label: 'Method' },
    { label: inH ? `Set point (${pi.pointUnit})` : 'Set point', align: 'right' },
    { label: inH ? `Method tolerance (±${pi.unit})` : 'Method tolerance ±', align: 'right' },
    { label: inH ? `Error applied (${pi.unit})` : 'Error applied', align: 'right' },
    { label: 'Verdict' },
    { label: 'Reason' },
    { label: 'Samples' },
  ];
}

function methodsTable(e: Env): Raw {
  const ids = [...new Set(e.runs.map((q) => q.r.methodId ?? ''))].sort();
  const multi = e.a.failures.length > 1 || !!e.chain;
  const rows: Part[][] = ids.map((id) => {
    const runs = e.runs.filter((q) => (q.r.methodId ?? '') === id);
    const tolSet = new Set<string>();
    for (const q of runs) {
      for (const reason of q.r.reasons) {
        if (reason.tolerance === undefined && reason.code !== 'not_used_by_method') continue;
        const pi = q.paramOf(reason.parameterKey);
        const text = reason.code === 'not_used_by_method' ? 'not used' : plusMinusU(reason.tolerance as number, reason.unit);
        tolSet.add(multi ? `${lowerFirst(pi.label)}: ${text}` : text);
      }
    }
    return [
      strong(id || 'None recorded'),
      e.lab.methods?.find((m) => m.id === id)?.name ?? '',
      join(tolSet.size ? [...tolSet].sort() : ['not on record'], br),
      String(runs.filter((q) => q.r.verdict === 'affected').length),
      String(runs.filter((q) => q.r.verdict === 'cleared').length),
    ];
  });
  return table([{ label: 'Method' }, { label: 'Name' }, { label: 'Tolerance on the failed parameter', align: 'right' }, { label: 'Affected', align: 'right' }, { label: 'Cleared', align: 'right' }], rows);
}

const levelStatusWord: Record<ChainLevelStatus, string> = {
  root: 'Failed item',
  window_open: 'Window open, locked',
  closed_by_later_evidence: 'Window closed by later evidence',
  cleared_by_margin: 'Cleared by margin',
  already_in_chain: 'Already assessed above',
  beyond_depth_limit: 'Not assessed: depth limit',
};

/** The chain as levels (standard, instrument, runs), each with its window, its runs and the sentence the engine wrote. */
function chainSection(e: Env): Raw {
  const chain = e.chain as ChainResult;
  const levels = table(
    [{ label: 'Level', align: 'right' }, { label: 'Item' }, { label: 'Questioned through' }, { label: 'Outcome' }, { label: 'Window' }, { label: 'Runs affected', align: 'right' }, { label: 'Runs cleared', align: 'right' }, { label: 'Locked' }],
    chain.levels.map((lv) => [
      String(lv.depth),
      strong(lv.instrumentName),
      lv.questionedBy ?? '',
      levelStatusWord[lv.status],
      lv.window ? `${lv.window.start ? dateTime(lv.window.start, e.tz) : 'first booking'} to ${dateTime(lv.window.end, e.tz)}` : '',
      lv.assessment && lv.depth > 0 ? String(lv.assessment.summary.affected) : '',
      lv.assessment && lv.depth > 0 ? String(lv.assessment.summary.cleared) : '',
      lv.lock ? 'Yes' : 'No',
    ]),
  );
  const notes = ul(chain.levels.map((lv) => x`${strong(`Level ${lv.depth}, ${lv.instrumentName}`)}: ${lv.note}`));
  const records = chain.levels.flatMap((lv) => lv.questioned);
  const recTable = records.length
    ? table(
        [{ label: 'Item' }, { label: 'Record' }, { label: 'Measured' }, { label: 'Used reference' }, { label: 'Reading', align: 'right' }, { label: 'Bound added', align: 'right' }, { label: 'Re-evaluated', align: 'right' }, { label: 'Limit ±', align: 'right' }, { label: 'Result' }],
        records.map((q) => [
          q.instrumentId,
          `${q.kind === 'check' ? (q.checkCode ?? 'check') : 'calibration'} (${q.evidenceId})`,
          dateTime(q.measuredAt, e.tz),
          q.referenceId,
          q.reading === null ? 'no value' : signedU(q.reading, q.unit),
          q.addedBound === null ? '' : withU(dec(q.addedBound), q.unit),
          q.reevaluated === null ? 'cannot be re-evaluated' : withU(dec(q.reevaluated), q.unit),
          withU(dec(q.limit), q.unit),
          q.valid ? 'Stays valid (inside the limit)' : strong('Rejected'),
        ]),
      )
    : '';
  return x`${sentence('A failed reference puts in question every check or calibration that used it inside its own suspect window. A questioned result is re-read with the reference’s worst-case error added; it stays valid evidence only while the sum is still inside the limit.')}${levels}${notes}${recTable ? x`${p(strong('Questioned results'))}${recTable}` : ''}`;
}

function artifactFor(e: Env, kind: ReportArtifact['kind'], ownerId?: string, projectKey?: string): ReportArtifact | undefined {
  return e.artifacts.find((q) => q.kind === kind && (ownerId === undefined || q.ownerId === ownerId) && (projectKey === undefined || q.projectKey === projectKey));
}

function artifactCell(q: ReportArtifact | undefined, what: string): Part {
  if (!q) return `${what} not created`;
  if (q.status === 'created' && q.externalKey) return jiraIssue(q.externalKey);
  if (q.status === 'failed') return `${what} could not be created yet. Retry it in Asfound.`;
  return `${what} is being created`;
}

function ownersTable(e: Env): Raw {
  const groups = new Map<string, { ownerId: string; projectKey: string; affected: string[] }>();
  for (const q of affectedRuns(e)) {
    const k = `${q.r.ownerId}\u0000${q.r.projectKey}`;
    const g = groups.get(k) ?? { ownerId: q.r.ownerId, projectKey: q.r.projectKey, affected: [] };
    g.affected.push(q.r.bookingId);
    groups.set(k, g);
  }
  const rows: Part[][] = [...groups.values()]
    .sort((m, n) => (personName(e, m.ownerId) + m.projectKey).localeCompare(personName(e, n.ownerId) + n.projectKey))
    .map((g) => [personName(e, g.ownerId), g.projectKey, artifactCell(artifactFor(e, 'owner_issue', g.ownerId, g.projectKey), 'Issue'), String(g.affected.length), g.affected.join(', ')]);
  return table([{ label: 'Owner' }, { label: 'Project' }, { label: 'Jira issue' }, { label: 'Runs affected', align: 'right' }, { label: 'Run IDs' }], rows);
}

function lockSection(e: Env): Raw {
  const up = e.a.upcomingBookingIds;
  const parts: Part[] = [
    sentence(
      `${e.lab.instrument.name} was taken out of service when the deviation opened (ISO/IEC 17025 6.4.9). ` +
        (up.length ? `${plural(up.length, 'upcoming booking')} ${up.length === 1 ? 'was' : 'were'} displaced so nobody uses it before it is cleared.` : 'No upcoming booking was displaced.'),
    ),
  ];
  const detail = up.map((id) => e.lab.bookings?.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b);
  if (detail.length) {
    parts.push(
      table(
        [{ label: 'Booking' }, { label: 'Date and time' }, { label: 'Owner' }, { label: 'Project' }],
        detail.map((b) => [strong(b.id), `${dateTime(b.start, e.tz)} to ${clock(b.end, e.tz)}`, personName(e, b.ownerId), b.projectKey]),
      ),
    );
  }
  return x`${parts}`;
}

function dispositionSection(e: Env): Raw {
  const affected = affectedRuns(e).map((q) => q.r);
  const byId = new Map(e.dev.runs.map((r) => [r.bookingId, r]));
  const decided = affected.filter((r) => byId.get(r.bookingId)?.disposition);
  if (decided.length === 0 && !e.closure) {
    return sentence(`Each owner decides what happens to their affected runs in the Jira issue: retest, accept with a justification, or discard. This section lists those decisions as they are made and is complete when the deviation closes. Decided so far: 0 of ${affected.length}.`);
  }
  const rows: Part[][] = affected.map((r) => {
    const d = byId.get(r.bookingId);
    return [
      strong(r.bookingId),
      personName(e, r.ownerId),
      d?.disposition ? dispositionWord[d.disposition] : em('Not decided'),
      d?.justification ?? '',
      d?.decidedBy ? (accountName(e, d.decidedBy) ?? 'a Jira user') : '',
      d?.decidedAt ? dateTime(d.decidedAt, e.tz) : '',
    ];
  });
  const lead = decided.length < affected.length ? sentence(`${decided.length} of ${affected.length} affected runs have a disposition.`) : '';
  return x`${lead}${table([{ label: 'Run' }, { label: 'Owner' }, { label: 'Decision' }, { label: 'Justification' }, { label: 'Decided by' }, { label: 'Date and time' }], rows)}`;
}

function closureSection(e: Env): Raw {
  const affected = affectedRuns(e).map((q) => q.r);
  const byId = new Map(e.dev.runs.map((r) => [r.bookingId, r]));
  const counts: Record<Disposition, number> = { retest: 0, accept: 0, discard: 0 };
  let decided = 0;
  for (const r of affected) {
    const d = byId.get(r.bookingId)?.disposition;
    if (d) { counts[d] += 1; decided += 1; }
  }
  const release = 'The instrument returns to service only after a passing result is recorded after the failed one (ISO/IEC 17025 7.10.1 f).';
  if (!e.closure) return sentence(`This deviation is open. It closes when every affected run has a disposition (${decided} of ${affected.length} so far). ${release}`);
  const closedAt = e.dev.closedAt ?? e.lab.now ?? e.a.assessedAt;
  const by = accountName(e, e.dev.closedBy);
  const split = (['retest', 'accept', 'discard'] as const).filter((k) => counts[k] > 0).map((k) => `${counts[k]} ${k}`).join(', ');
  return sentence(`Closed on ${dateTime(closedAt, e.tz)}${by ? ` by ${by}` : ''}. All ${affected.length} affected ${affected.length === 1 ? 'run has' : 'runs have'} a disposition${split ? `: ${split}` : ''}. ${release}`);
}

function basisSection(e: Env): Raw {
  const t = trigger(e);
  return x`${sentence(
    `Asfound computed this assessment on ${dateTime(e.a.assessedAt, e.tz)} (${e.tz}) from the booking log, the calibration and check records of ${e.lab.instrument.name}, and the tolerance each method states. ` +
      `The window starts at the last evidence that the failed parameter was good at that point. A check counts only for the parameters it measures, and a calibration point has its own window. ` +
      `Both ends are included. Each run is read at its own set point, and it is affected when the error there is larger than its method tolerance. Cancelled and no-show bookings are not runs.`,
  )}${sentence(
    `The impact analysis on previous results follows ISO/IEC 17025:2017 7.10.1 c). Runs that are not affected stay on record with their reason (7.10.2), so a reviewer can see why they were cleared. ` +
      `Engine ${e.a.engineVersion}, input fingerprint ${e.a.inputHash}${t ? `, result ${t.id}` : ''}.`,
  )}`;
}

/* ---------- the page ---------- */

function statusLine(e: Env): Raw {
  const open = e.dev.status !== 'closed' && !e.closure;
  const badge = open ? status(e.dev.status === 'opening' ? 'OPENING' : 'OPEN', 'Grey') : status('CLOSED', 'Green');
  const by = accountName(e, e.dev.openedBy);
  return p(strong(e.dev.number), ' ', badge, ` Opened ${dateTime(e.dev.openedAt, e.tz)}${by ? ` by ${by}` : ''}. Instrument `, strong(e.lab.instrument.id), '.');
}

function jsmSection(e: Env): Raw {
  const q = artifactFor(e, 'jsm_request');
  if (!q) return sentence('No service request was created for this deviation. Create one in Asfound to ask for repair or recalibration.');
  if (q.status === 'created' && q.externalKey) return sentence('Service request for repair or recalibration: ', jiraIssue(q.externalKey));
  if (q.status === 'failed') return sentence('The service request could not be created yet. Retry it in Asfound.');
  return sentence('The service request is being created.');
}

function liveStatus(e: Env): Raw | '' {
  const m = e.lab.macro;
  if (!m) return '';
  return x`${h2('Live status')}${sentence('This block reads the current state of the deviation from Asfound.')}${adfExtension(`ari:cloud:ecosystem::extension/${m.extensionId}`, 'Asfound deviation status', { deviationId: e.dev.id ?? e.dev.number, deviationNumber: e.dev.number })}`;
}

/** The Forge macro in storage format (Confluence Cloud adf-extension form); the deviation id travels as a parameter. */
export function forgeMacro(extensionId: string, deviationId: string, deviationNumber: string): string {
  return render(adfExtension(`ari:cloud:ecosystem::extension/${extensionId}`, 'Asfound deviation status', { deviationId, deviationNumber }));
}

function body(e: Env, withTrace: boolean, files: string[]): string {
  const out: Part[] = [];
  out.push(statusLine(e), summaryPanel(e), liveStatus(e));

  out.push(h2('Failed result'), failedResultTable(e));

  out.push(h2('Suspect window'), windowTable(e));
  if (withTrace) e.a.failures.forEach((f, i) => out.push(p(attachmentImage(files[i], `Evidence trace for ${e.lab.instrument.name}, ${f.label}`))));

  out.push(h2('Evidence used and ignored'), evidenceTable(e));

  if (e.chain) out.push(h2('Reference chain'), chainSection(e));

  const affected = affectedRuns(e);
  const cleared = clearedRuns(e);
  out.push(h2(`Runs affected (${affected.length})`), affected.length ? table(runColumns(e), affected.map((q) => runRow(e, q)), 'wide') : sentence('No run is affected.'));
  out.push(
    h2(`Runs cleared (${cleared.length})`),
    sentence('These runs fall inside the window but are not affected. They stay on record with their reason (ISO/IEC 17025 7.10.2).'),
    cleared.length ? table(runColumns(e), cleared.map((q) => runRow(e, q)), 'wide') : sentence('No run was cleared.'),
  );
  if (e.runs.length) out.push(h2('Methods and tolerances'), methodsTable(e));

  out.push(h2('Owners notified'), affected.length ? ownersTable(e) : sentence('No owner needs to be notified.'));
  out.push(h2('Service request'), jsmSection(e));
  out.push(h2('Instrument lock'), lockSection(e));
  out.push(h2('Dispositions'), dispositionSection(e));
  out.push(h2('Closure'), closureSection(e));
  out.push(h2('How this was assessed'), basisSection(e));
  return render(out);
}

function build(dev: ReportDeviation, a: ReportAssessment, artifacts: ReportArtifact[], lab: ReportLab, closure: boolean): ReportOutput {
  const e = makeEnv(dev, a, artifacts, lab, closure);
  const files = traceFilenames(dev, a, lab);
  const checkNames: Record<string, string> = {};
  for (const c of lab.instrument.checks ?? []) checkNames[c.code] = c.name;
  const attachments: ReportAttachment[] = a.failures.map((f, i) => {
    const par = lab.instrument.parameters.find((q) => q.key === f.parameterKey);
    const worst = f.failingPoints.reduce((m, w) => (Math.abs(w.error ?? 0) > Math.abs(m.error ?? 0) ? w : m), f.failingPoints[0]);
    return {
      filename: files[i],
      contentType: 'image/svg+xml',
      data: renderTrace({
        failure: f,
        param: par ?? { key: f.parameterKey, label: f.label, unit: f.unit, points: [], acceptanceLimit: f.acceptanceLimit },
        tracedPoint: worst.point,
        assessment: a,
        evidence: lab.evidence ?? [],
        timeZone: lab.timeZone,
        instrumentName: lab.instrument.name,
        checkNames,
      }),
    };
  });
  return {
    title: reportTitle(dev, a, lab),
    storage: body(e, true, files),
    storageWithoutTrace: body(e, false, files),
    attachments,
    pageProperties: { 'content-appearance-draft': 'full-width', 'content-appearance-published': 'full-width' },
  };
}

/** The report as filed when the deviation opens (and rebuilt whenever a disposition changes). */
export function buildImpactReport(deviation: ReportDeviation, assessment: ReportAssessment, artifacts: ReportArtifact[], lab: ReportLab): ReportOutput {
  return build(deviation, assessment, artifacts, lab, false);
}

/** The new page version written at closure: same page, same title, status CLOSED, dispositions and the closing record filled. */
export function buildClosureVersion(deviation: ReportDeviation, assessment: ReportAssessment, artifacts: ReportArtifact[], lab: ReportLab): ReportOutput {
  return build(deviation, assessment, artifacts, lab, true);
}
