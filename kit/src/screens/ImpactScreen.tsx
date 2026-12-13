/* The impact view: the dense working screen. Main object: the trace with the suspect window.
   The figure the manager came for sits beside the title; the decision is one action. */
import { useMemo, useState } from 'react';
import { AppBar } from './AppBar';
import { EvidenceTrace, LegendItem } from '../object/EvidenceTrace';
import { TriageList } from '../object/TriageList';
import { Button, Field } from '../components/controls';
import { Icon } from '../components/Icon';
import { Person, StateSign } from '../components/display';
import { hplc3AsFound, hplc3Evidence, hplc3Failing, hplc3Runs, lastCalibration, methods, NOW, ovenParam } from '../data/sample';
import { fmt, lastGoodBefore, triage, type AsFound } from '../domain/triage';
import { day, dayTime, days } from '../object/time';

const parse = (s: string) => Number(s.trim().replace('−', '-').replace(',', '.'));
const bad = (s: string) => s.trim() === '' || Number.isNaN(parse(s)) || Math.abs(parse(s)) > 20;

export function ImpactScreen({ onOpen }: { onOpen?: () => void }) {
  const [raw, setRaw] = useState<Record<number, string>>({ 25: '0.2', 40: '1.4', 60: '0.4' });
  const [focusRun, setFocusRun] = useState<string | null>(null);
  const asFound: AsFound = useMemo(() => {
    const out: AsFound = {};
    for (const k of [25, 40, 60]) out[k] = bad(raw[k]) ? hplc3AsFound[k] : parse(raw[k]);
    return out;
  }, [raw]);
  const failing = useMemo(() => ({ ...hplc3Failing, error: asFound[40] }), [asFound]);
  const fails = Object.values(asFound).some((v) => Math.abs(v) > ovenParam.limit);
  const { items, window } = useMemo(() => triage(ovenParam, hplc3Evidence, failing, asFound, hplc3Runs, methods), [failing, asFound]);
  const lastGood = lastGoodBefore(hplc3Evidence, failing)!;
  const inWin = items.filter((i) => i.verdict !== 'outside');
  const affected = inWin.filter((i) => i.verdict === 'affected');
  const owners = [...new Map(affected.map((i) => [`${i.run.person}|${i.run.project}`, i.run])).values()];

  return (
    <div className="bt-screen bt-impact">
      <AppBar value="board" />
      <main className="bt-impact__main">
        <nav className="bt-crumbs bt-label" aria-label="Breadcrumb">
          <a href="#board" className="bt-crumbs__a">Instruments</a>
          <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
          <span>HPLC-3</span>
        </nav>

        <header className="bt-impact__head">
          <div className="bt-impact__id">
            <p className="bt-tag">HPLC-3</p>
            <h1 className="bt-title">Column oven read {fmt(asFound[40], ovenParam)} at 40 °C during calibration</h1>
            <dl className="bt-impact__facts">
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Instrument</dt><dd>Agilent 1260 Infinity II LC</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Certificate</dt><dd>{hplc3Failing.ref}</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Measured</dt><dd>{dayTime(hplc3Failing.at)}</dd></div>
            </dl>
          </div>
          <div className="bt-impact__figure" aria-live="polite">
            <p className={`bt-display ${affected.length ? 'bt-signal-text' : ''}`}>{affected.length}</p>
            <div>
              <p className="bt-strong">{affected.length === 1 ? 'run affected' : 'runs affected'}</p>
              <p className="bt-label">out of {inWin.length} on HPLC-3 since the weekly oven check on {day(lastGood.at)}</p>
            </div>
          </div>
        </header>

        <section className="bt-stage" aria-label="Evidence trace of HPLC-3">
          <div className="bt-stage__bar">
            <fieldset className="bt-asfound">
              <legend className="bt-label">As found on the certificate</legend>
              <div className="bt-asfound__fields">
              {[25, 40, 60].map((k) => (
                <Field
                  key={k}
                  label={`at ${k} °C`}
                  unit="°C"
                  inputMode="decimal"
                  value={raw[k]}
                  onChange={(e) => setRaw((r) => ({ ...r, [k]: e.target.value }))}
                  error={bad(raw[k]) ? 'Enter a number' : undefined}
                  className={Math.abs(asFound[k]) > ovenParam.limit ? 'is-over' : ''}
                />
              ))}
              </div>
            </fieldset>
            <div className="bt-legend" aria-label="Legend">
              <LegendItem kind="check">Weekly oven check</LegendItem>
              <LegendItem kind="sst">System suitability, does not check the oven</LegendItem>
              <LegendItem kind="window">{`Suspect window, ${days(window.from.at, window.to.at)} days`}</LegendItem>
              <LegendItem kind="affected">Affected</LegendItem>
              <LegendItem kind="cleared">Cleared</LegendItem>
            </div>
          </div>
          <EvidenceTrace
            parameter={ovenParam}
            evidence={hplc3Evidence}
            items={items}
            failing={failing}
            lastGood={lastGood}
            range={['2026-11-16T00:00', '2026-12-12T00:00']}
            now={NOW}
            lockedSince={NOW}
            height={400}
            focusRun={focusRun}
            onFocusRun={setFocusRun}
            drawIn
            label={`HPLC-3 evidence trace. ${affected.length} of ${inWin.length} runs in the suspect window are affected.`}
          />
          <p className="bt-label bt-stage__foot">
            The window starts at the last weekly oven check, not at the last calibration on {day(lastCalibration.at)}, which would put {days(lastCalibration.at, hplc3Failing.at)} days of runs in question.
          </p>
        </section>

        <div className="bt-impact__cols">
          <TriageList items={inWin} p={ovenParam} focusRun={focusRun} onFocusRun={setFocusRun} />

          <aside className="bt-act" aria-label="Open a deviation">
            <h2 className="bt-heading">Open a deviation</h2>
            <p className="bt-body bt-quiet">Nothing is created until you press the button. Each item is read back after it is made.</p>
            <ul className="bt-act__list">
              <li><StateSign kind="locked" size={20} /><div><p className="bt-strong">Lock HPLC-3</p><p className="bt-label">New bookings are refused until it passes a check</p></div></li>
              <li><Icon name="issue" size={20} /><div><p className="bt-strong">{owners.length} Jira {owners.length === 1 ? 'issue' : 'issues'}, one per owner and project</p>
                <div className="bt-act__people">{owners.map((o) => <Person key={`${o.person}${o.project}`} name={o.person} detail={o.project} size="s" />)}</div></div></li>
              <li><Icon name="wrench" size={20} /><div><p className="bt-strong">Service request in JSM</p><p className="bt-label">Oven repair and recalibration</p></div></li>
              <li><Icon name="page" size={20} /><div><p className="bt-strong">Impact assessment in Confluence</p><p className="bt-label">For QA: every run with its reason</p></div></li>
            </ul>
            <Button variant="primary" size="l" block onClick={onOpen} disabled={!fails || affected.length === 0}>
              {!fails ? 'Every point is within the limit' : affected.length === 0 ? 'No run is affected' : `Open deviation and notify ${new Set(owners.map((o) => o.person)).size} people`}
            </Button>
          </aside>
        </div>
      </main>
    </div>
  );
}
