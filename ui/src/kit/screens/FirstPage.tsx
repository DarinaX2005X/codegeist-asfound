/* The first full page on an empty Jira site. One start area on the identity field holding a
   piece of what Asfound makes (the sample lab's real trace, cut by the field's edge);
   below it, faint slots in the shape of the board that will fill. */
import { AppBar } from './AppBar';
import { Button } from '../components/controls';
import { Icon } from '../components/Icon';
import { EvidenceTrace } from '../object/EvidenceTrace';
import { hplc3AsFound, hplc3Evidence, hplc3Failing, hplc3Runs, methods, NOW, ovenParam } from '../data/sample';
import { triage } from '../domain/triage';

export function FirstPage() {
  const { items, window } = triage(ovenParam, hplc3Evidence, hplc3Failing, hplc3AsFound, hplc3Runs, methods);
  return (
    <div className="bt-screen bt-first">
      <AppBar empty />
      <main className="bt-first__main">
        <section className="bt-start bt-on-field" aria-labelledby="start-title">
          <div className="bt-start__text">
            <h1 id="start-title" className="bt-hero">Know which runs a failed calibration touched</h1>
            <p className="bt-body bt-start__lede">
              Record the as-found result from a certificate. Asfound goes back, point by point, to the last check that proved each one,
              tests every run since then against its own method’s tolerance and opens the work for each owner in Jira.
            </p>
            <div className="bt-start__actions">
              <Button variant="primary" size="l" icon="bench">Load sample lab</Button>
              <Button variant="secondary" size="l" icon="plus">Add an instrument</Button>
            </div>
            <p className="bt-label bt-start__note">
              The sample lab is a biotech QC lab with 14 instruments, half a year of bookings and one calibration that just failed. It stays apart from your own records and can be removed in one step.
            </p>
          </div>
          <figure className="bt-start__object">
            <EvidenceTrace
              parameter={ovenParam}
              evidence={hplc3Evidence}
              items={items}
              failing={hplc3Failing}
              lastGood={window.from}
              range={['2026-11-20T00:00', '2026-12-15T00:00']}
              now={NOW}
              height={380}
              quietNotes
              label={`Example from the sample lab: HPLC-3, ${items.filter((i) => i.verdict === 'affected').length} runs affected, ${items.filter((i) => i.verdict === 'cleared').length} cleared`}
            />
          </figure>
        </section>

        <section className="bt-first__slots" aria-labelledby="slots-title">
          <div className="bt-first__slotshead">
            <h2 id="slots-title" className="bt-heading">Your instruments</h2>
            <Button variant="quiet" icon="upload">Import from CSV</Button>
          </div>
          <div className="bt-first__grid">
            <button type="button" className="bt-ghost bt-ghost--action">
              <Icon name="plus" size={20} />
              <span className="bt-strong">Add an instrument</span>
              <span className="bt-label">Its model, the parameters you calibrate and their limits</span>
            </button>
            <div className="bt-ghost" aria-hidden="true"><i /><i /><b /><i /></div>
            <div className="bt-ghost" aria-hidden="true"><i /><i /><b /><i /></div>
          </div>
        </section>
      </main>
    </div>
  );
}
