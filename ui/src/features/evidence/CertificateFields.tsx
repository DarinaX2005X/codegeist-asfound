// The certificate as the manager reads it: one line per calibrated parameter, one field per point, as found (and
// as left after adjustment). Every keystroke goes to the engine; a value outside the instrument limit turns signal
// at once, before anything else moves.
import {useEffect,useState} from 'react';
import type { InstrumentParameter, PointResult } from '@domain/impact';
import type { CheckDefinition } from '@domain/types';
import { Field, Segmented, Select } from '../../kit/components/controls';
import { StateSign } from '../../kit/components/display';
import { parseNumber, pointKey, pointsFor, type Draft, type Side } from './draft';
import { decimalsFor, plusMinus, pointLabel, signed } from './reasons';

interface Props {
  draft: Draft;
  params: InstrumentParameter[];
  checks: CheckDefinition[];
  errors: Record<string, string>;
  side: Side;
  onSide: (s: Side) => void;
  onChange: (d: Draft) => void;
  tzLabel: string;
  locked?: boolean;
  fixedVisit?: boolean;
}

export function CertificateFields({ draft, params, checks, errors, side, onSide, onChange, tzLabel, locked, fixedVisit }: Props) {
  const [detail,setDetail]=useState(draft.kind==='check'||!draft.certificateRef);
  useEffect(()=>{
    const first=params[0]?.key+'.';
    if(Object.keys(errors).some(k=>!k.startsWith(first)))setDetail(true);
  },[errors,params]);
  const check = checks.find((c) => c.code === draft.checkCode);
  const set = (key: string, pt: number | null, v: string) => {
    const cur = draft.values[key]?.[pointKey(pt)] ?? { found: '', left: '' };
    onChange({ ...draft, values: { ...draft.values, [key]: { ...draft.values[key], [pointKey(pt)]: { ...cur, [side]: v } } } });
  };
  const rows = params.map((p) => ({ p, pts: pointsFor(p, draft.kind, check) })).filter((r) => r.pts.length);
  const markOnly = draft.kind === 'check' && rows.every(({ p, pts }) => pts.every((pt) => !(draft.values[p.key]?.[pointKey(pt)]?.found ?? '').trim()));

  return (
    <fieldset className="bt-asfound bt-cert" disabled={locked}>
      <legend className="bt-visually-hidden">Result to record</legend>
      <div className="bt-cert__meta" hidden={!detail}>
        <Segmented
          label="What was measured"
          value={draft.kind}
          onChange={(v) => onChange({ ...draft, kind: v as Draft['kind'], checkCode: v === 'check' ? (draft.checkCode || checks[0]?.code || '') : '' })}
          options={[{ value: 'calibration', label: 'Calibration' }, { value: 'check', label: 'Intermediate check' }]}
        />
        {draft.kind === 'check' ? (
          <div className="bt-cert__check">
            <Select
              label="Check"
              value={draft.checkCode}
              onChange={(v) => onChange({ ...draft, checkCode: v })}
              options={checks.map((c) => ({ value: c.code, label: c.name, detail: coverText(c, params) }))}
            />
          </div>
        ) : null}
        <Field
          className="bt-cert__when"
          label="Measured"
          readOnly={fixedVisit}
          hint={errors.measured ? undefined : fixedVisit ? `Recorded visit · ${tzLabel}` : tzLabel}
          error={errors.measured}
          value={draft.measured}
          onChange={(e) => onChange({ ...draft, measured: e.target.value })}
          placeholder="2026-12-13 10:00"
          inputMode="numeric"
        />
        {draft.kind === 'calibration' ? (
          <Field
            className="bt-cert__ref"
            label="Certificate"
            value={draft.certificateRef}
            onChange={(e) => onChange({ ...draft, certificateRef: e.target.value })}
            placeholder="Number on the certificate"
          />
        ) : null}
      </div>

      <div className="bt-cert__sidebar">
        <span className="bt-label">{side === 'found' ? 'Before adjustment' : 'After adjustment'}</span>
        <Segmented label="Which column of the certificate" value={side} onChange={(v) => onSide(v as Side)} options={[{ value: 'found', label: 'As found' }, { value: 'left', label: 'As left' }]} />
      </div>

      <div className="bt-cert__rows">
        {rows.map(({ p, pts },idx) => {
          if (idx && !detail) return null;
          const d = decimalsFor(p);
          return (
            <div className="bt-cert__row" key={p.key}>
              <div className="bt-cert__param">
                <span className="bt-strong">{p.label}</span>
                <span className="bt-label">Limit {plusMinus(p.acceptanceLimit, p.unit, d)}</span>
              </div>
              <div className="bt-cert__fields">
                {pts.map((pt) => {
                  const k = `${p.key}.${pointKey(pt)}`;
                  const raw = draft.values[p.key]?.[pointKey(pt)]?.[side] ?? '';
                  const v = parseNumber(raw);
                  const over = side === 'found' && typeof v === 'number' && !Number.isNaN(v) && Math.abs(v) > p.acceptanceLimit + 1e-9;
                  return (
                    <div className="af-reading-point" key={k}>
                    <Field
                      label={pt === null ? 'Error' : pointLabel(p, pt)}
                      unit={p.unit}
                      inputMode="decimal"
                      value={raw}
                      onChange={(e) => set(p.key, pt, e.target.value)}
                      error={errors[`${k}.${side}`]}
                      className={over ? 'is-over' : ''}
                      aria-label={`${p.label} ${side === 'found' ? 'as found' : 'as left'} at ${pointLabel(p, pt)}`}
                    />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" className="af-expand bt-label" onClick={()=>setDetail(v=>!v)} aria-expanded={detail}>{detail?'Fewer fields':'More fields'}</button>
      {markOnly ? (
        <div className="bt-cert__mark">
          <span className="bt-label">This check has no numbers. Record whether it passed.</span>
          <Segmented label="Check result" value={draft.outcome} onChange={(v) => onChange({ ...draft, outcome: v as 'pass' | 'fail' })} options={[{ value: 'pass', label: 'Passed' }, { value: 'fail', label: 'Failed' }]} />
        </div>
      ) : null}
      {errors.checkCode ? <p className="bt-field__msg bt-field__msg--error"><StateSign kind="out-of-tolerance" size={14} />{errors.checkCode}</p> : null}
    </fieldset>
  );
}

function coverText(c: CheckDefinition, params: InstrumentParameter[]) {
  return c.covers.map((cv) => {
    const p = params.find((x) => x.key === cv.parameterKey);
    if (!p) return cv.parameterKey;
    return cv.points ? `${p.label} at ${cv.points.map((pt) => pointLabel(p, pt)).join(', ')}` : p.label;
  }).join('; ');
}

/** The recorded values, read only, in the same arrangement as the fields. */
export function CertificateRecord({ params, results }: { params: InstrumentParameter[]; results: PointResult[] }) {
  const rows = params.map((p) => ({ p, rs: results.filter((r) => r.parameterKey === p.key) })).filter((r) => r.rs.length);
  const [all,showAll]=useState(false);
  return (
    <div className="bt-cert__rows bt-cert__rows--record">
      {rows.filter(({p,rs},i)=>i===0 || all || rs.some(r=>Math.abs(r.asFoundError??0)>p.acceptanceLimit)).map(({ p, rs }) => {
        const d = decimalsFor(p);
        return (
          <div className="bt-cert__row" key={p.key}>
            <div className="bt-cert__param">
              <span className="bt-strong">{p.label}</span>
              <span className="bt-label">Limit {plusMinus(p.acceptanceLimit, p.unit, d)}</span>
            </div>
            <dl className="bt-cert__values">
              {rs.map((r) => {
                const over = typeof r.asFoundError === 'number' && Math.abs(r.asFoundError) > p.acceptanceLimit + 1e-9;
                return (
                  <div className={`bt-cert__value ${over ? 'is-over' : ''}`} key={pointKey(r.point)}>
                    <dt className="bt-label">at {pointLabel(p, r.point)}</dt>
                    <dd>
                      <span className="bt-figure">{typeof r.asFoundError === 'number' ? signed(r.asFoundError, p.unit, d) : 'no value'}</span>
                      {typeof r.asLeftError === 'number' ? <span className="bt-label">left at {signed(r.asLeftError, p.unit, d)}</span> : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        );
      })}
      {rows.length>1 && <button className="af-expand" aria-expanded={all} onClick={()=>showAll(!all)}>{all?'Fewer fields':'All readings'}</button>}
    </div>
  );
}
