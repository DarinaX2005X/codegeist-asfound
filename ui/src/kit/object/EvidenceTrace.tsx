/*
  The product's object: an instrument's evidence trace.
  Time runs left to right; the vertical axis is the error of one parameter at the traced point.
  Evidence that covers the parameter (checks, calibrations) are points on the trace, the
  instrument's limit is the quiet band. Evidence that does not cover it (system suitability)
  sits on the time axis and never opens or closes anything. When a result fails, the suspect
  window opens from the last covering evidence to the measurement, and each run stands in it
  as the tolerance bracket of its own method, with the error that applies to it as a dot:
  dot outside the bracket = affected, dot inside = cleared. The same grammar as the mark.
*/
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Evidence, Parameter, PointWindow, Triaged } from '../domain/triage';
import { fmt } from '../domain/triage';
import { clock, day, dayTime, days, t } from './time';

export interface TraceProps {
  parameter: Parameter;
  evidence: Evidence[];
  items: Triaged[];
  failing?: Evidence;
  lastGood?: Evidence;
  range: [string, string];
  now: string;
  lockedSince?: string;
  height?: number;
  focusRun?: string | null;
  onFocusRun?: (id: string | null) => void;
  drawIn?: boolean;
  quietNotes?: boolean;
  windows?: PointWindow[];    // per calibrated point: drawn as rows under the time axis
  label: string;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function EvidenceTrace(props: TraceProps) {
  const { parameter: p, evidence, items, failing, lastGood, range, now, lockedSince, height = 340, focusRun, onFocusRun, drawIn, quietNotes, label, windows } = props;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [played, setPlayed] = useState(!drawIn);
  useEffect(() => {
    if (!drawIn || width === 0) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setPlayed(true)));
    return () => cancelAnimationFrame(id);
  }, [drawIn, width]);

  const W = Math.max(width, 200);
  const narrow = W < 640;
  const pad = narrow ? { l: 40, r: 14, t: 52, b: 44 } : { l: 60, r: 24, t: 60, b: 48 };
  const H = height;
  // on a phone column the camera moves closer: the window keeps its width, older weeks leave the frame
  const x0 = narrow && lastGood ? Math.max(t(range[0]), t(lastGood.at) - 5 * 86400000) : t(range[0]);
  const x1 = t(range[1]);
  const plotR = W - pad.r;
  const X = (iso: string) => pad.l + ((t(iso) - x0) / (x1 - x0)) * (plotR - pad.l);
  const err = failing?.error ?? 0;
  const ymax = Math.max(p.limit * 2.5, Math.abs(err)*1.2, 0.000001);
  const plotB = H - pad.b;
  const Y = (v: number) => pad.t + ((ymax - Math.max(-ymax, Math.min(ymax, v))) / (2 * ymax)) * (plotB - pad.t);

  const ticks: string[] = [];
  const d = new Date(x0);
  d.setUTCHours(0, 0, 0, 0);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  for (; d.getTime() <= x1; d.setUTCDate(d.getUTCDate() + 7)) ticks.push(d.toISOString().slice(0, 16));
  const tickStride = Math.max(1, Math.ceil(ticks.length * 62 / (plotR-pad.l)));
  const yTicks: number[] = [];
  const tickStep = Math.max(p.limit,Math.ceil(ymax/(3*p.limit))*p.limit,1e-7);
  for(let k=-Math.floor(ymax/tickStep);k<=Math.floor(ymax/tickStep);k++) yTicks.push(k*tickStep);

  const inRange = (iso: string) => t(iso) >= x0 && t(iso) <= x1;
  const covering = evidence.filter((e) => e.covers.includes(p.tracedPoint)).sort((a, b) => t(a.at) - t(b.at));
  const good = covering.filter((e) => !failing || e.id !== failing.id);
  // the line enters from the left edge if earlier evidence exists
  const prior = good.filter((e) => t(e.at)<x0).pop();
  const shown = good.filter((e) => inRange(e.at));
  const solidPts = [...(prior ? [{ x: pad.l, y: Y(prior.error) }] : []), ...shown.map((e) => ({ x: X(e.at), y: Y(e.error) }))];
  const sst = evidence.filter((e) => e.covers.length === 0 && inRange(e.at));
  // one row per calibrated point under the time axis: its own window, side by side
  const stripTop = plotB + 56;
  const rowH = 30;
  const stripH = windows && windows.length > 1 ? windows.length * rowH + 40 : 0;

  const wx0 = lastGood ? Math.max(pad.l, X(lastGood.at)) : 0;
  const wx1 = failing ? X(failing.at) : 0;
  const ww = Math.max(1, wx1 - wx0);
  const ey = Y(err);
  const inWindow = items.filter((i) => i.verdict !== 'outside');
  const affected = inWindow.filter((i) => i.verdict === 'affected').length;
  const cap = narrow ? 3.5 : 5;

  return (
    <div className={`bt-trace ${played ? 'is-played' : ''}`} ref={ref} style={{ height: H + stripH }}>
      {width > 0 ? (
        <svg width={W} height={H + stripH} role="img" aria-label={label} className="bt-trace__svg">
          <defs>
            <pattern id="bt-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="7" height="7" fill="var(--bt-signal-wash)" />
              <rect width="1.5" height="7" fill="var(--bt-signal)" opacity="0.32" />
            </pattern>
          </defs>

          {/* far plane: windows of other failed points (lighter), the traced point's window, lock, limit band */}
          {failing && windows
            ? windows.filter((w) => w.failed && w.point !== p.tracedPoint).map((w) => {
              const a = Math.max(pad.l, X(w.from.at));
              return <rect key={w.point} x={a} y={pad.t - 12} width={Math.max(0, wx1 - a)} height={plotB - pad.t + 12} fill="var(--bt-signal-wash)" opacity="0.5" />;
            })
            : null}
          {failing && lastGood ? (
            <rect className="bt-trace__window" x={wx0} y={pad.t - 12} width={ww} height={plotB - pad.t + 12} fill="var(--bt-signal-wash)" style={{ transformOrigin: `${wx0}px 0` }} />
          ) : null}
          {lockedSince ? (
            <rect x={X(lockedSince)} y={pad.t - 12} width={Math.max(0, X(now) - X(lockedSince))} height={plotB - pad.t + 12} fill="url(#bt-hatch)" />
          ) : null}
          <rect x={pad.l} y={Y(p.limit)} width={plotR - pad.l} height={Y(-p.limit) - Y(p.limit)} fill="var(--bt-band)" />
          <line x1={pad.l} x2={plotR} y1={Y(p.limit)} y2={Y(p.limit)} className="bt-trace__limit" />
          <line x1={pad.l} x2={plotR} y1={Y(-p.limit)} y2={Y(-p.limit)} className="bt-trace__limit" />
          <line x1={pad.l} x2={plotR} y1={Y(0)} y2={Y(0)} className="bt-trace__nominal" />

          {/* axes */}
          {yTicks.map((v) => (
            <text key={v} x={pad.l - 10} y={Y(v) + 4} textAnchor="end" className="bt-trace__axis">
              {v === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(narrow && p.limit>=1 ? 0 : p.decimals)}`}
            </text>
          ))}
          <text x={pad.l - 10} y={pad.t - 26} textAnchor="end" className="bt-trace__axis">{p.unit}</text>
          {!narrow ? (
            <text x={pad.l + 8} y={Y(-p.limit) - 8} className="bt-trace__axis">Instrument limit ±{p.limit.toFixed(p.decimals)} {p.unit} at {p.tracedPoint} {p.setPointUnit ?? p.unit}</text>
          ) : null}
          <line x1={pad.l} x2={plotR} y1={plotB} y2={plotB} className="bt-trace__base" />
          {ticks.filter((_,i)=>i%tickStride===0).map((tk) => (
            <g key={tk}>
              <line x1={X(tk)} x2={X(tk)} y1={pad.t-12} y2={plotB} stroke="currentColor" opacity=".1" />
              <line x1={X(tk)} x2={X(tk)} y1={plotB} y2={plotB + 6} className="bt-trace__tick" />
              <text x={X(tk)} y={plotB + 24} textAnchor="middle" className="bt-trace__axis">{day(tk)}</text>
            </g>
          ))}
          {/* system suitability: on the axis, because it does not measure this parameter */}
          {sst.map((e) => (
            <rect key={e.id} x={X(e.at) - 3} y={plotB - 3} width={6} height={6} className="bt-sst" />
          ))}

          {/* the stage: each run as its method's tolerance bracket */}
          {items.map((it) => {
            const mid = (t(it.run.start) + t(it.run.end)) / 2;
            const x = pad.l + ((mid - x0) / (x1 - x0)) * (plotR - pad.l);
            if (x < pad.l || x > plotR) return null;
            const focused = focusRun === it.run.id;
            const delay = it.verdict === 'outside' ? 0 : Math.max(0, ((x - wx0) / ww) * 260);
            const unused = it.reasonKind === 'unused';
            const tol = it.method.tolerance;
            const top = Y(tol);
            const bot = Y(-tol);
            const clipped = tol >= ymax;
            if (it.verdict === 'outside') {
              // runs not in question stand on the time axis as short ticks of the run log
              return <line key={it.run.id} x1={x} x2={x} y1={plotB - 12} y2={plotB} className="bt-run-tick" />;
            }
            return (
              <g
                key={it.run.id}
                className={`bt-run bt-run--${it.verdict} ${unused ? 'bt-run--unused' : ''} ${it.reasonKind === 'proven' ? 'bt-run--proven' : ''} ${focused ? 'is-focused' : ''}`}
                style={{ '--d': `${delay}ms` } as CSSProperties}
                tabIndex={onFocusRun?0:undefined}
                role={onFocusRun?"button":"img"}
                onClick={()=>onFocusRun?.(it.run.id)}
                onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onFocusRun?.(it.run.id)}}}
                aria-label={`${it.run.id}, ${dayTime(it.run.start)}, ${it.run.person}, ${it.method.name}: ${it.verdict}. ${it.reason}`}
                onMouseEnter={() => onFocusRun?.(it.run.id)}
                onMouseLeave={() => onFocusRun?.(null)}
                onFocus={() => onFocusRun?.(it.run.id)}
                onBlur={() => onFocusRun?.(null)}
              >
                <rect x={x - 10} y={pad.t - 12} width={20} height={plotB - pad.t + 12} className="bt-run__hit" />
                {unused ? (
                  <line x1={x} x2={x} y1={Y(0) - 10} y2={Y(0) + 10} className="bt-run__stem" strokeDasharray="2 3" />
                ) : (
                  <>
                    <line x1={x} x2={x} y1={top} y2={bot} className="bt-run__stem" />
                    {clipped ? null : <line x1={x - cap} x2={x + cap} y1={top} y2={top} className="bt-run__cap" />}
                    {clipped ? null : <line x1={x - cap} x2={x + cap} y1={bot} y2={bot} className="bt-run__cap" />}
                    {it.error !== null && it.reasonKind !== 'proven' ? <circle cx={x} cy={Y(it.error)} r={narrow ? 3 : 3.75} className="bt-run__dot" /> : null}
                  </>
                )}
                {focused && quietNotes ? (
                  <text x={x} y={pad.t - 20} textAnchor="middle" className="bt-trace__note">{it.run.id}</text>
                ) : null}
              </g>
            );
          })}

          {/* the trace */}
          <polyline points={solidPts.map((q) => `${q.x},${q.y}`).join(' ')} className="bt-trace__line" />
          {failing && lastGood ? <line x1={X(lastGood.at)} y1={Y(lastGood.error)} x2={wx1} y2={ey} className="bt-trace__unknown" /> : null}
          {shown.map((e) =>
            e.kind === 'calibration' ? (
              <rect key={e.id} x={X(e.at) - 4.5} y={Y(e.error) - 4.5} width={9} height={9} className={e.pass && Math.abs(e.error)<=p.limit?"bt-ev":"bt-ev bt-ev--fail"} transform={`rotate(45 ${X(e.at)} ${Y(e.error)})`} />
            ) : (
              <circle key={e.id} cx={X(e.at)} cy={Y(e.error)} r={4.5} className={e.pass && Math.abs(e.error)<=p.limit?"bt-ev":"bt-ev bt-ev--fail"} />
            ),
          )}
          {failing ? <rect x={wx1 - 6.5} y={ey - 6.5} width={13} height={13} className="bt-ev bt-ev--fail" transform={`rotate(45 ${wx1} ${ey})`} /> : null}

          {/* near plane: notes tied to their things */}
          {failing && lastGood ? (
            <g>
              <line x1={wx0} x2={wx0} y1={pad.t - 40} y2={plotB} className="bt-trace__edge" />
              <line x1={wx1} x2={wx1} y1={pad.t - 40} y2={plotB} className="bt-trace__edge bt-trace__edge--fail" />
              {!narrow && !quietNotes && wx0>202 && ww>212 ? (
                <>
                  <text x={wx0 - 8} y={pad.t - 36} textAnchor="end" className="bt-trace__note">Last good {lastGood.kind}</text>
                  <text x={wx0 - 8} y={pad.t - 19} textAnchor="end" className="bt-trace__note bt-trace__note--quiet">{dayTime(lastGood.at)}</text>
                  <text x={wx0 + 8} y={pad.t - 36} className="bt-trace__note bt-trace__note--signal">{windows ? `${p.tracedPoint} ${p.setPointUnit ?? p.unit} window` : 'Suspect window'}, {days(lastGood.at, failing.at)} days</text>
                  <text x={wx0 + 8} y={pad.t - 19} className="bt-trace__note bt-trace__note--quiet">Measured {day(failing.at)}, {clock(failing.at)}</text>
                </>
              ) : (
                <>
                  <text x={wx0 + 6} y={pad.t - 30} className="bt-trace__note bt-trace__note--quiet">{day(lastGood.at)}</text>
                  <text x={wx1 - 6} y={pad.t - 30} textAnchor="end" className="bt-trace__note bt-trace__note--signal">{day(failing.at)}</text>
                </>
              )}
              {!narrow && W-wx1>100 ? <text x={wx1 + 12} y={ey + 6} className="bt-trace__found">{fmt(err, p)}</text> : null}
            </g>
          ) : null}
          <line x1={X(now)} x2={X(now)} y1={pad.t - 12} y2={plotB} className="bt-trace__now" />
          {!narrow ? <text x={X(now) + 4} y={plotB + 40} textAnchor="middle" className="bt-trace__axis bt-trace__axis--now">Now</text> : null}

          {/* each calibrated point's own window, side by side on the same time axis */}
          {stripH ? (
            <g className="bt-points">
              <text x={pad.l} y={stripTop - 12} className="bt-trace__note">Window per calibrated point</text>
              {[...windows!].sort((a, b) => a.point - b.point).map((w, i) => {
                const y = stripTop + i * rowH;
                const raw0 = X(w.from.at);
                const off = raw0 < pad.l;
                const bx0 = Math.max(pad.l, raw0);
                const bx1 = X(w.to.at);
                const value = fmt(w.error, p);
                const since = `${w.from.kind} on ${day(w.from.at)}`;
                const text = narrow ? value : w.failed ? `${value} from ${since}` : `${value} within limit`;
                const inside = off || bx1 - bx0 > (narrow ? 96 : 246);
                return (
                  <g key={w.point} className={`bt-points__row ${w.failed ? 'is-open' : ''}`}>
                    <text x={pad.l - 10} y={y + 17} textAnchor="end" className="bt-points__pt">{w.point} {p.setPointUnit ?? p.unit}</text>
                    <rect x={bx0} y={y + 3} width={Math.max(2, bx1 - bx0)} height={20} rx={2} className="bt-points__bar" />
                    {off ? <path d={`M${pad.l + 7} ${y + 7} L${pad.l + 2} ${y + 13} L${pad.l + 7} ${y + 19}`} className="bt-points__off" /> : null}
                    <text x={inside ? bx0 + (off ? 14 : 8) : bx0 - 8} y={y + 17} textAnchor={inside ? 'start' : 'end'} className="bt-points__txt">
                      {text}
                    </text>
                  </g>
                );
              })}
            </g>
          ) : null}
        </svg>
      ) : null}
      <p className="bt-visually-hidden" aria-live="polite">{failing ? `${affected} of ${inWindow.length} runs in the window are affected.` : ''}</p>
    </div>
  );
}

/* ---------- The same object at card size: band, evidence, the ageing tail, the due mark ---------- */

/** Six weeks back and two weeks ahead, so a due date in the next fortnight stands in the frame. */
const miniSpan = (now: string) => [t(now) - 42 * 86400000, t(now) + 14 * 86400000] as const;

export function MiniTrace({
  parameter: p, evidence, now, due, health, lockedSince,
}: {
  parameter: Parameter; evidence: Evidence[]; now: string; due?: string; health: string; lockedSince?: string;
}) {
  const width = 300;
  const height = 64;
  const [x0, x1] = miniSpan(now);
  const X = (iso: string) => 2 + ((t(iso) - x0) / (x1 - x0)) * (width - 4);
  const ymax = Math.max(p.limit * 1.8, ...evidence.map((e) => Math.abs(e.error) * 1.2));
  const Y = (v: number) => 8 + ((ymax - v) / (2 * ymax)) * (height - 16);
  const ev = [...evidence].filter((e) => e.covers.length > 0).sort((a, b) => t(a.at) - t(b.at));
  const good = ev.filter((e) => e.pass);
  const fail = ev.find((e) => !e.pass);
  const last = good[good.length - 1];
  const prior = good.filter((e) => t(e.at) < x0).pop();
  const shown = good.filter((e) => t(e.at) >= x0);
  const pts = [...(prior ? [`0,${Y(prior.error)}`] : []), ...shown.map((e) => `${X(e.at)},${Y(e.error)}`)];
  const tone = health === 'out-of-tolerance' ? 'signal' : health === 'due-soon' || health === 'overdue' ? 'caution' : 'ink';
  const hatch = `bt-mh-${p.key}-${health}`;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} className={`bt-mini bt-mini--${tone}`} aria-hidden="true" preserveAspectRatio="none">
      <defs>
        <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="var(--bt-signal-wash)" />
          <rect width="1.5" height="6" fill="var(--bt-signal)" opacity="0.35" />
        </pattern>
      </defs>
      <rect x={0} y={Y(p.limit)} width={width} height={Y(-p.limit) - Y(p.limit)} fill="var(--bt-band)" />
      <line x1={0} x2={width} y1={Y(0)} y2={Y(0)} className="bt-mini__nominal" />
      {lockedSince ? <rect x={X(lockedSince)} y={0} width={width - X(lockedSince)} height={height} fill={`url(#${hatch})`} /> : null}
      {due && t(due) <= x1 && t(due) >= x0 ? <line x1={X(due)} x2={X(due)} y1={4} y2={height - 4} className="bt-mini__due" /> : null}
      <polyline points={pts.join(' ')} className="bt-mini__line" />
      {fail && last ? <line x1={X(last.at)} y1={Y(last.error)} x2={X(fail.at)} y2={Y(fail.error)} className="bt-mini__unknown" /> : null}
      {!fail && last ? <line x1={X(last.at)} y1={Y(last.error)} x2={X(now)} y2={Y(last.error)} className="bt-mini__tail" /> : null}
      <line x1={X(now)} x2={X(now)} y1={4} y2={height - 4} className="bt-mini__now" />
    </svg>
  );
}

/* Points drawn in HTML over the stretched mini trace so circles stay round. */
export function MiniPoints({ parameter: p, evidence, now }: { parameter: Parameter; evidence: Evidence[]; now: string }) {
  const [x0, x1] = miniSpan(now);
  const ymax = Math.max(p.limit * 1.8, ...evidence.map((e) => Math.abs(e.error) * 1.2));
  const ev = evidence.filter((e) => e.covers.length > 0 && t(e.at) >= x0);
  return (
    <>
      {ev.map((e) => (
        <span
          key={e.id}
          className={`bt-mini__pt ${e.pass ? '' : 'is-fail'} ${e.kind === 'calibration' ? 'is-cal' : ''}`}
          style={{ left: `${((t(e.at) - x0) / (x1 - x0)) * 100}%`, top: `${((8 + ((ymax - e.error) / (2 * ymax)) * 48) / 64) * 100}%` }}
        />
      ))}
    </>
  );
}

export function LegendItem({ kind, children }: { kind: 'check' | 'sst' | 'fail' | 'affected' | 'cleared' | 'window' | 'locked'; children: string }) {
  return (
    <span className="bt-legend__item">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        {kind === 'check' ? <circle cx="9" cy="9" r="4.5" className="bt-ev" /> : null}
        {kind === 'sst' ? <rect x="6" y="6" width="6" height="6" className="bt-sst" /> : null}
        {kind === 'fail' ? <rect x="4" y="4" width="10" height="10" transform="rotate(45 9 9)" className="bt-ev bt-ev--fail" /> : null}
        {kind === 'affected' ? (
          <g className="bt-run bt-run--affected">
            <line x1="7" x2="7" y1="9" y2="17" className="bt-run__stem" /><line x1="3" x2="11" y1="9" y2="9" className="bt-run__cap" /><line x1="3" x2="11" y1="17" y2="17" className="bt-run__cap" />
            <circle cx="14" cy="4" r="3" className="bt-run__dot" />
          </g>
        ) : null}
        {kind === 'cleared' ? (
          <g className="bt-run bt-run--cleared">
            <line x1="9" x2="9" y1="2" y2="16" className="bt-run__stem" /><line x1="5" x2="13" y1="2" y2="2" className="bt-run__cap" /><line x1="5" x2="13" y1="16" y2="16" className="bt-run__cap" />
            <circle cx="9" cy="9" r="3" className="bt-run__dot" />
          </g>
        ) : null}
        {kind === 'window' ? <rect x="1" y="2" width="16" height="14" fill="var(--bt-signal-wash)" /> : null}
        {kind === 'locked' ? <rect x="1" y="2" width="16" height="14" fill="url(#bt-hatch)" /> : null}
      </svg>
      {children}
    </span>
  );
}
