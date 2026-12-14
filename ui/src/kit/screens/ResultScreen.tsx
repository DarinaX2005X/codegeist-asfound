/* The moment of the result: the deviation is open. Every created thing is read back with its
   key, the row of affected runs waits for decisions, the trace closes behind the lock. */
import { AppBar } from './AppBar';
import { EvidenceTrace } from '../object/EvidenceTrace';
import { CreatedRow, DispositionLedger } from '../object/Deviation';
import { Button } from '../components/controls';
import { Person, StateWord } from '../components/display';
import { hplc3AsFound, hplc3Evidence, hplc3Failing, hplc3Runs, methods, NOW, ovenParam, projects } from '../data/sample';
import { groupBy, triage } from '../domain/triage';
import { dayTime } from '../object/time';

const keys: Record<string, string> = { 'Priya Raman|STAB': 'STAB-218', 'Daniel Reyes|REL': 'REL-1043', 'Lukas Hoffmann|TT': 'TT-77' };

export function ResultScreen() {
  const { items, window } = triage(ovenParam, hplc3Evidence, hplc3Failing, hplc3AsFound, hplc3Runs, methods);
  const affected = items.filter((i) => i.verdict === 'affected');
  const byOwner = groupBy(affected, (i) => `${i.run.person}|${i.run.project}`);
  return (
    <div className="bt-screen bt-result">
      <AppBar value="deviations" />
      <main className="bt-result__main">
        <header className="bt-result__head">
          <div>
            <p className="bt-tag">DEV-002</p>
            <h1 className="bt-title">Deviation open for HPLC-3</h1>
            <p className="bt-body bt-quiet">Opened {dayTime(NOW)}. The owners have their issues and the impact assessment is with QA.</p>
          </div>
          <StateWord kind="locked">HPLC-3 locked</StateWord>
        </header>

        <div className="bt-result__grid">
          <section className="bt-result__made" aria-labelledby="made-title">
            <h2 id="made-title" className="bt-heading">Created and read back</h2>
            <ul className="bt-created__list">
              {byOwner.map(([k, list]) => {
                const [owner, project] = k.split('|');
                return (
                  <CreatedRow
                    key={k}
                    icon="issue"
                    state="created"
                    keyLabel={keys[k]}
                    title={<Person name={owner} detail={projects[project]} size="s" />}
                    detail={`${list.length} affected runs, ${new Set(list.flatMap((i) => i.run.samples)).size} samples listed`}
                  />
                );
              })}
              <CreatedRow icon="wrench" state="created" keyLabel="LABS-64" title="Oven repair and recalibration, HPLC-3" detail="Lab Services, waiting for the vendor" />
              <CreatedRow icon="page" state="created" keyLabel="QA space" title="Impact assessment DEV-002, HPLC-3" detail="Window, evidence used and why SST was not, every run with its reason" />
              <CreatedRow icon="lock" state="created" keyLabel="Bookings" title={`HPLC-3 locked from ${dayTime(NOW)}`} detail="New bookings are refused until a passing check" />
            </ul>
          </section>

          <section className="bt-result__close" aria-labelledby="close-title">
            <h2 id="close-title" className="bt-heading">What happens to each run</h2>
            <DispositionLedger runs={affected.map((i) => ({ id: i.run.id, owner: i.run.person, d: null }))} onSelect={() => {}} />
            <div className="bt-result__actions">
              <Button variant="primary" icon="page">Open the impact assessment</Button>
              <Button variant="quiet">Back to HPLC-3</Button>
            </div>
          </section>
        </div>

        <section className="bt-stage bt-stage--quiet" aria-label="HPLC-3 after the deviation">
          <EvidenceTrace
            parameter={ovenParam}
            evidence={hplc3Evidence}
            items={items}
            failing={hplc3Failing}
            lastGood={window.from}
            range={['2026-11-16T00:00', '2026-12-12T00:00']}
            now={NOW}
            lockedSince={NOW}
            height={260}
            quietNotes
            label="HPLC-3 evidence trace with the suspect window and the lock"
          />
        </section>
      </main>
    </div>
  );
}
