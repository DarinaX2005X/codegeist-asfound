// The evidence trace as a standalone SVG: a pure function of the stored assessment and the instrument's evidence.
// Same object as the kit's EvidenceTrace (kit/src/object/EvidenceTrace.tsx): time left to right, the error of one
// parameter at the traced point on the vertical axis, evidence that covers it as points on the line, evidence that does
// not (system suitability) as small squares on the axis, the suspect window as a wash, every run as its method's
// tolerance bracket with the error that applies to it as a dot (dot outside the bracket = affected). Literal colours
// from DESIGN, no CSS variables: Confluence shows the file as an image.
import type { EvidenceEvent, ImpactAssessment, InstrumentParameter, ParameterFailure, PointWindow, Reason } from '../domain/impact';
import { dateTime, dayMonth, dec, localMidnight, ms, plain, signed, span } from './format';
import { esc } from './xml';

const C = {
  paper: '#fdfdfa',
  ink: '#112b36',
  ink2: '#475c65',
  ink3: '#73838a',
  rule: '#cad5d7',
  signal: '#d34327',
  signalText: '#be311f',
  wash: '#ffe7e0',
  band: '#e6edee',
};
const FONT = "font-family=\"Archivo, 'Segoe UI', Arial, sans-serif\"";

export interface TraceParams {
  failure: ParameterFailure;
  param: InstrumentParameter;
  tracedPoint: number | null;
  assessment: ImpactAssessment;
  evidence: EvidenceEvent[];
  timeZone: string;
  instrumentName: string;
  /** Check code -> readable name ("OVEN-WK" -> "weekly oven check"). */
  checkNames?: Record<string, string>;
}

const sameP = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-9);

function covers(e: EvidenceEvent, key: string, point: number | null): boolean {
  const c = e.covers.find((x) => x.parameterKey === key);
  if (!c) return false;
  return c.points === null || point === null || c.points.some((x) => sameP(x, point));
}

function errorAt(e: EvidenceEvent, key: string, point: number | null): number | null {
  const r = e.results.find((x) => x.parameterKey === key && sameP(x.point, point)) ?? e.results.find((x) => x.parameterKey === key && x.point === null);
  return r && typeof r.asFoundError === 'number' ? r.asFoundError : null;
}

const niceCeil = (v: number): number => {
  const steps = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100];
  return steps.find((s) => s >= v) ?? Math.ceil(v);
};

interface RunMark {
  id: string;
  mid: number;
  kind: 'affected' | 'cleared' | 'unused' | 'proven';
  tol: number | null;
  err: number | null;
}

export function renderTrace(tp: TraceParams): string {
  const { failure: f, param: p, tracedPoint, assessment, evidence, timeZone: tz } = tp;
  const key = f.parameterKey;
  const unit = f.unit;
  const traced = f.failingPoints.find((w) => sameP(w.point, tracedPoint)) ?? f.failingPoints[0];
  const failingEvent = evidence.find((e) => e.id === assessment.triggerEventId);

  // time frame of the traced point
  const wEnd = ms(traced.end);
  const known = [
    ...assessment.runs.map((r) => ms(r.start)),
    ...evidence.filter((e) => covers(e, key, traced.point)).map((e) => ms(e.measuredAt)),
  ];
  const wStart = traced.start ? ms(traced.start) : Math.min(...known, wEnd);
  const spanMs = Math.max(wEnd - wStart, 6 * 3600e3);
  const x0 = wStart - Math.max(36 * 3600e3, spanMs * 0.22);
  const x1 = wEnd + Math.max(24 * 3600e3, spanMs * 0.12);

  const W = 1040;
  const pad = { l: 78, r: 30, t: 92, b: 58 };
  const plotH = 300;
  const plotB = pad.t + plotH;
  const plotR = W - pad.r;
  const X = (t: number) => pad.l + ((t - x0) / (x1 - x0)) * (plotR - pad.l);

  // runs of this parameter
  const marks: RunMark[] = [];
  for (const r of assessment.runs) {
    const reason: Reason | undefined = r.reasons.find((x) => x.parameterKey === key);
    if (!reason) continue;
    const mid = (ms(r.start) + ms(r.end)) / 2;
    if (mid < x0 || mid > x1) continue;
    const kind: RunMark['kind'] = reason.code === 'not_used_by_method' ? 'unused' : reason.code === 'set_point_proven_good' ? 'proven' : r.verdict;
    marks.push({ id: r.bookingId, mid, kind, tol: reason.tolerance ?? null, err: typeof reason.error === 'number' ? reason.error : null });
  }

  const err = traced.error ?? 0;
  const maxTol = Math.max(0, ...marks.filter((m) => m.kind === 'affected' || m.kind === 'cleared').map((m) => m.tol ?? 0));
  const ymax = niceCeil(Math.max(f.acceptanceLimit * 2.5, Math.abs(err) * 1.35, Math.min(maxTol * 1.15, f.acceptanceLimit * 6)));
  const Y = (v: number) => pad.t + ((ymax - Math.max(-ymax, Math.min(ymax, v))) / (2 * ymax)) * plotH;

  // axis ticks at lab-local midnights
  const rangeDays = (x1 - x0) / 86400e3;
  const stepDays = rangeDays <= 16 ? 1 : rangeDays <= 70 ? 7 : rangeDays <= 200 ? 14 : 30;
  const ticks: number[] = [];
  for (let t = localMidnight(x0, tz) + 86400e3; t <= x1; t += stepDays * 86400e3) ticks.push(t);
  const yStep = ymax <= 3 ? 0.5 : ymax <= 6 ? 1 : ymax <= 12 ? 2 : ymax <= 30 ? 5 : 10;
  const yTicks: number[] = [];
  for (let v = -Math.floor(ymax / yStep) * yStep; v <= ymax + 1e-9; v += yStep) yTicks.push(Math.round(v * 1000) / 1000);

  // evidence on the trace
  const cover = evidence
    .filter((e) => covers(e, key, traced.point) && e.id !== assessment.triggerEventId)
    .sort((a, b) => ms(a.measuredAt) - ms(b.measuredAt));
  const before = cover.filter((e) => ms(e.measuredAt) < x0).pop();
  const shown = cover.filter((e) => ms(e.measuredAt) >= x0 && ms(e.measuredAt) <= x1);
  const evY = (e: EvidenceEvent) => Y(errorAt(e, key, traced.point) ?? 0);
  const linePts = [...(before ? [`${pad.l},${evY(before).toFixed(1)}`] : []), ...shown.map((e) => `${X(ms(e.measuredAt)).toFixed(1)},${evY(e).toFixed(1)}`)];
  const lastGood = traced.start ? cover.filter((e) => ms(e.measuredAt) <= ms(traced.start!)).pop() : undefined;
  const uncovered = evidence.filter((e) => e.outcome === 'pass' && !e.covers.some((c) => c.parameterKey === key) && ms(e.measuredAt) >= x0 && ms(e.measuredAt) <= x1);

  // per-point window rows
  const rows = f.failingPoints.length > 1 ? [...f.failingPoints].sort((a, b) => (a.point ?? 0) - (b.point ?? 0)) : [];
  const rowH = 32;
  const stripTop = plotB + 78;
  const stripH = rows.length ? 30 + rows.length * rowH : 0;
  const legendY = plotB + 66 + stripH + (rows.length ? 22 : 0);
  const H = legendY + 44;

  const evName = (code: string | null, kind: string | null) =>
    code ? (tp.checkNames?.[code] ?? `${code} check`).replace(/^./, (c) => c.toLowerCase()) : kind === 'calibration' ? 'calibration' : 'earlier evidence';
  const pointText = traced.point === null ? '' : ` at ${plain(traced.point)}${p.setPointUnit ? ` ${p.setPointUnit}` : ` ${p.unit}`}`;
  const title = `${tp.instrumentName}: ${f.label.toLowerCase()}${pointText} as found ${signed(err)} ${unit}, limit ±${dec(f.acceptanceLimit)} ${unit}`;
  const affectedCount = marks.filter((m) => m.kind === 'affected').length;
  const desc =
    `Evidence trace. The suspect window runs from ${traced.start ? dateTime(traced.start, tz) : 'the first booking'} to ${dateTime(traced.end, tz)}. ` +
    `${affectedCount} of ${marks.filter((m) => m.kind === 'affected' || m.kind === 'cleared').length} runs shown are affected.`;

  const o: string[] = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d" ${FONT}>`);
  o.push(`<title id="t">${esc(title)}</title><desc id="d">${esc(desc)}</desc>`);
  o.push(`<rect width="${W}" height="${H}" fill="${C.paper}"/>`);
  o.push(`<text x="${pad.l}" y="30" font-size="19" font-weight="600" fill="${C.ink}">${esc(`${tp.instrumentName}, ${f.label.toLowerCase()}${pointText}`)}</text>`);
  o.push(`<text x="${pad.l}" y="52" font-size="14" fill="${C.ink2}">${esc(`As found ${signed(err)} ${unit}, instrument limit ±${dec(f.acceptanceLimit)} ${unit}. Suspect window ${span(traced.start ?? new Date(wStart).toISOString(), traced.end)}.`)}</text>`);

  // far plane: window, limit band
  const wx0 = Math.max(pad.l, X(wStart));
  const wx1 = X(wEnd);
  o.push(`<rect x="${wx0.toFixed(1)}" y="${pad.t - 14}" width="${Math.max(1, wx1 - wx0).toFixed(1)}" height="${plotH + 14}" fill="${C.wash}"/>`);
  o.push(`<rect x="${pad.l}" y="${Y(f.acceptanceLimit).toFixed(1)}" width="${plotR - pad.l}" height="${(Y(-f.acceptanceLimit) - Y(f.acceptanceLimit)).toFixed(1)}" fill="${C.band}"/>`);
  for (const s of [1, -1]) o.push(`<line x1="${pad.l}" x2="${plotR}" y1="${Y(s * f.acceptanceLimit).toFixed(1)}" y2="${Y(s * f.acceptanceLimit).toFixed(1)}" stroke="${C.ink3}" stroke-width="1" stroke-dasharray="5 4"/>`);
  o.push(`<line x1="${pad.l}" x2="${plotR}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" stroke="${C.rule}" stroke-width="1"/>`);

  // axes
  for (const v of yTicks) {
    o.push(`<text x="${pad.l - 10}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="${C.ink3}">${v === 0 ? '0' : esc(signed(v, 0))}</text>`);
  }
  o.push(`<text x="${pad.l - 10}" y="${pad.t - 26}" text-anchor="end" font-size="12" fill="${C.ink2}">${esc(unit)}</text>`);
  o.push(`<text x="${pad.l + 8}" y="${(Y(-f.acceptanceLimit) + 18).toFixed(1)}" font-size="12" fill="${C.ink2}">${esc(`Instrument limit ±${dec(f.acceptanceLimit)} ${unit}`)}</text>`);
  o.push(`<line x1="${pad.l}" x2="${plotR}" y1="${plotB}" y2="${plotB}" stroke="${C.ink3}" stroke-width="1.25"/>`);
  for (const t of ticks) {
    o.push(`<line x1="${X(t).toFixed(1)}" x2="${X(t).toFixed(1)}" y1="${plotB}" y2="${plotB + 6}" stroke="${C.ink3}" stroke-width="1"/>`);
    o.push(`<text x="${X(t).toFixed(1)}" y="${plotB + 24}" text-anchor="middle" font-size="12" fill="${C.ink3}">${esc(dayMonth(t + 3 * 3600e3, tz))}</text>`);
  }
  for (const e of uncovered) {
    o.push(`<rect x="${(X(ms(e.measuredAt)) - 3).toFixed(1)}" y="${plotB - 3}" width="6" height="6" fill="${C.ink3}"/>`);
  }

  // runs as tolerance brackets
  const cap = 5;
  for (const m of marks) {
    const x = X(m.mid);
    if (m.kind === 'proven') {
      o.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${plotB - 12}" y2="${plotB}" stroke="${C.ink3}" stroke-width="1.5"/>`);
      continue;
    }
    if (m.kind === 'unused' || m.tol === null) {
      o.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${(Y(0) - 10).toFixed(1)}" y2="${(Y(0) + 10).toFixed(1)}" stroke="${C.ink3}" stroke-width="1.5" stroke-dasharray="2 3"/>`);
      continue;
    }
    const colour = m.kind === 'affected' ? C.signal : C.ink;
    const top = Y(m.tol);
    const bot = Y(-m.tol);
    const clipped = m.tol >= ymax;
    o.push(`<g data-run="${esc(m.id)}" data-verdict="${m.kind}">`);
    o.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${top.toFixed(1)}" y2="${bot.toFixed(1)}" stroke="${colour}" stroke-width="2"/>`);
    if (!clipped) {
      o.push(`<line x1="${(x - cap).toFixed(1)}" x2="${(x + cap).toFixed(1)}" y1="${top.toFixed(1)}" y2="${top.toFixed(1)}" stroke="${colour}" stroke-width="2"/>`);
      o.push(`<line x1="${(x - cap).toFixed(1)}" x2="${(x + cap).toFixed(1)}" y1="${bot.toFixed(1)}" y2="${bot.toFixed(1)}" stroke="${colour}" stroke-width="2"/>`);
    }
    if (m.err !== null) o.push(`<circle cx="${x.toFixed(1)}" cy="${Y(m.err).toFixed(1)}" r="3.75" fill="${colour}"/>`);
    o.push('</g>');
  }

  // the trace
  if (linePts.length > 1) o.push(`<polyline points="${linePts.join(' ')}" fill="none" stroke="${C.ink}" stroke-width="2"/>`);
  if (lastGood) {
    o.push(`<line x1="${X(ms(lastGood.measuredAt)).toFixed(1)}" y1="${evY(lastGood).toFixed(1)}" x2="${wx1.toFixed(1)}" y2="${Y(err).toFixed(1)}" stroke="${C.ink3}" stroke-width="1.5" stroke-dasharray="3 4"/>`);
  }
  for (const e of shown) {
    const cx = X(ms(e.measuredAt));
    const cy = evY(e);
    if (e.kind === 'calibration') o.push(`<rect x="${(cx - 4.5).toFixed(1)}" y="${(cy - 4.5).toFixed(1)}" width="9" height="9" fill="${C.paper}" stroke="${C.ink}" stroke-width="2" transform="rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})"/>`);
    else o.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${C.paper}" stroke="${C.ink}" stroke-width="2"/>`);
  }
  const fy = Y(err);
  o.push(`<rect x="${(wx1 - 6.5).toFixed(1)}" y="${(fy - 6.5).toFixed(1)}" width="13" height="13" fill="${C.signal}" transform="rotate(45 ${wx1.toFixed(1)} ${fy.toFixed(1)})"/>`);

  // notes tied to their things
  o.push(`<line x1="${wx0.toFixed(1)}" x2="${wx0.toFixed(1)}" y1="${pad.t - 44}" y2="${plotB}" stroke="${C.ink2}" stroke-width="1.25"/>`);
  o.push(`<line x1="${wx1.toFixed(1)}" x2="${wx1.toFixed(1)}" y1="${pad.t - 44}" y2="${plotB}" stroke="${C.signal}" stroke-width="1.25"/>`);
  const lastGoodText = traced.start ? `Last good: ${evName(traced.startCheckCode, traced.startEvidenceKind)}` : 'No earlier evidence on record';
  const anchorLeft = wx0 - pad.l > 190;
  if (anchorLeft) {
    o.push(`<text x="${(wx0 - 8).toFixed(1)}" y="${pad.t - 38}" text-anchor="end" font-size="12.5" font-weight="600" fill="${C.ink}">${esc(lastGoodText)}</text>`);
    o.push(`<text x="${(wx0 - 8).toFixed(1)}" y="${pad.t - 22}" text-anchor="end" font-size="12" fill="${C.ink2}">${esc(traced.start ? dateTime(traced.start, tz) : 'window opens at the first booking')}</text>`);
  } else {
    o.push(`<text x="${(wx0 + 8).toFixed(1)}" y="${pad.t - 64}" font-size="12.5" font-weight="600" fill="${C.ink}">${esc(lastGoodText)}${traced.start ? esc(`, ${dateTime(traced.start, tz)}`) : ''}</text>`);
  }
  o.push(`<text x="${(wx0 + 8).toFixed(1)}" y="${pad.t - 38}" font-size="12.5" font-weight="600" fill="${C.signalText}">${esc(`Suspect window, ${span(traced.start ?? new Date(wStart).toISOString(), traced.end)}`)}</text>`);
  o.push(`<text x="${(wx0 + 8).toFixed(1)}" y="${pad.t - 22}" font-size="12" fill="${C.ink2}">${esc(`to the failed ${failingEvent?.kind === 'check' ? 'check' : 'calibration'}, ${dateTime(traced.end, tz)}`)}</text>`);
  o.push(`<text x="${(wx1 + 12).toFixed(1)}" y="${(fy + 5).toFixed(1)}" font-size="16" font-weight="600" fill="${C.signalText}">${esc(`${signed(err)} ${unit}`)}</text>`);

  // each failing point's own window on the same axis
  if (rows.length) {
    o.push(`<text x="${pad.l}" y="${stripTop - 14}" font-size="12.5" font-weight="600" fill="${C.ink}">Window per calibrated point</text>`);
    rows.forEach((w: PointWindow, i) => {
      const y = stripTop + i * rowH;
      const raw0 = w.start ? X(ms(w.start)) : pad.l - 1;
      const off = raw0 < pad.l;
      const bx0 = Math.max(pad.l, raw0);
      const bx1 = X(ms(w.end));
      const label = `${w.point === null ? '' : plain(w.point)} ${p.setPointUnit ?? p.unit}`.trim();
      const text = `${w.error === null ? 'no value' : `${signed(w.error)} ${unit}`}, ${w.start ? `since the ${evName(w.startCheckCode, w.startEvidenceKind)}, ${dayMonth(ms(w.start) + 3 * 3600e3, tz)}` : 'no earlier evidence on record'}, ${span(w.start ?? new Date(wStart).toISOString(), w.end)}`;
      const inside = bx1 - bx0 > 360;
      o.push(`<text x="${pad.l - 10}" y="${y + 17}" text-anchor="end" font-size="12.5" fill="${C.ink}">${esc(label)}</text>`);
      o.push(`<rect x="${bx0.toFixed(1)}" y="${y + 3}" width="${Math.max(2, bx1 - bx0).toFixed(1)}" height="20" rx="2" fill="${C.wash}" stroke="${C.signal}" stroke-width="1"/>`);
      if (off) o.push(`<path d="M${pad.l + 8} ${y + 7} L${pad.l + 3} ${y + 13} L${pad.l + 8} ${y + 19}" fill="none" stroke="${C.signalText}" stroke-width="1.5"/>`);
      o.push(`<text x="${inside ? (bx0 + (off ? 16 : 8)).toFixed(1) : (bx0 - 8).toFixed(1)}" y="${y + 17}" text-anchor="${inside ? 'start' : 'end'}" font-size="12" fill="${C.ink}">${esc(text)}</text>`);
    });
  }

  // legend
  const ly = legendY;
  let lx = pad.l;
  const item = (draw: string, label: string, w: number) => {
    o.push(draw);
    o.push(`<text x="${lx + 22}" y="${ly + 5}" font-size="12" fill="${C.ink2}">${esc(label)}</text>`);
    lx += w;
  };
  item(`<rect x="${lx + 4}" y="${ly - 4}" width="9" height="9" fill="${C.paper}" stroke="${C.ink}" stroke-width="2" transform="rotate(45 ${lx + 8.5} ${ly + 0.5})"/>`, 'Calibration', 120);
  item(`<circle cx="${lx + 9}" cy="${ly}" r="4.5" fill="${C.paper}" stroke="${C.ink}" stroke-width="2"/>`, 'Check that measures this parameter', 250);
  item(`<rect x="${lx + 6}" y="${ly - 3}" width="6" height="6" fill="${C.ink3}"/>`, 'Check that does not (never opens the window)', 310);
  item(`<g stroke="${C.signal}" stroke-width="2"><line x1="${lx + 6}" x2="${lx + 6}" y1="${ly - 3}" y2="${ly + 9}"/><line x1="${lx + 2}" x2="${lx + 10}" y1="${ly - 3}" y2="${ly - 3}"/><line x1="${lx + 2}" x2="${lx + 10}" y1="${ly + 9}" y2="${ly + 9}"/></g><circle cx="${lx + 15}" cy="${ly - 8}" r="3" fill="${C.signal}"/>`, 'Affected run', 120);
  item(`<g stroke="${C.ink}" stroke-width="2"><line x1="${lx + 8}" x2="${lx + 8}" y1="${ly - 6}" y2="${ly + 6}"/><line x1="${lx + 4}" x2="${lx + 12}" y1="${ly - 6}" y2="${ly - 6}"/><line x1="${lx + 4}" x2="${lx + 12}" y1="${ly + 6}" y2="${ly + 6}"/></g><circle cx="${lx + 8}" cy="${ly}" r="3" fill="${C.ink}"/>`, 'Cleared run', 110);
  o.push(`<text x="${pad.l}" y="${ly + 28}" font-size="11.5" fill="${C.ink3}">${esc('Each run is drawn as the tolerance bracket of its own method. The dot is the error that applies to it.')}</text>`);
  o.push('</svg>');
  return o.join('');
}
