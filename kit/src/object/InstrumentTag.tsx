/* The health board card: an instrument's label, with its evidence trace running edge to edge. */
import type { Instrument } from '../data/sample';
import { MiniPoints, MiniTrace } from './EvidenceTrace';
import { StateWord } from '../components/display';
import { Button } from '../components/controls';
import { day, dayTime, dayYear, days } from './time';

const word = {
  'in-tolerance': 'In tolerance',
  'due-soon': 'Due soon',
  overdue: 'Calibration overdue',
  'out-of-tolerance': 'Out of tolerance',
} as const;

export function InstrumentTag({ inst, now, onOpen, affectedRuns, hover }: { inst: Instrument; now: string; onOpen?: () => void; affectedRuns?: number; hover?: boolean }) {
  const good = inst.evidence.filter((e) => e.pass && e.covers.length > 0).sort((a, b) => a.at.localeCompare(b.at));
  const last = good[good.length - 1];
  const fail = inst.evidence.find((e) => !e.pass);
  return (
    <article className={`bt-itag bt-itag--${inst.health} ${hover ? 'is-hover' : ''}`} aria-label={`${inst.id}, ${word[inst.health]}`}>
      <header className="bt-itag__head">
        <div className="bt-itag__id">
          <h3 className="bt-tag">{inst.id}</h3>
          <p className="bt-body">{inst.maker} {inst.model}</p>
        </div>
        <StateWord kind={inst.health}>{word[inst.health]}</StateWord>
      </header>

      <figure className="bt-itag__trace">
        <div className="bt-itag__plot">
          <MiniTrace parameter={inst.parameter} evidence={inst.evidence} now={now} due={inst.calibrationDue} health={inst.health} lockedSince={inst.lockedSince} />
          <MiniPoints parameter={inst.parameter} evidence={inst.evidence} now={now} />
        </div>
        <figcaption className="bt-label">{inst.parameter.label}, last six weeks</figcaption>
      </figure>

      <dl className="bt-itag__facts">
        <div className="bt-kv">
          <dt className="bt-label">Last good evidence</dt>
          <dd>{last ? `${day(last.at)}, ${last.title.toLowerCase()}` : 'None recorded'}</dd>
        </div>
        {inst.health === 'out-of-tolerance' && fail ? (
          <div className="bt-kv">
            <dt className="bt-label">Failed calibration</dt>
            <dd className="bt-signal-text">{dayTime(fail.at)}</dd>
          </div>
        ) : inst.health === 'overdue' ? (
          <div className="bt-kv">
            <dt className="bt-label">Calibration was due</dt>
            <dd className="bt-caution-text">{dayYear(inst.calibrationDue)}, {days(inst.calibrationDue, now)} days ago</dd>
          </div>
        ) : inst.dueNote ? (
          <div className="bt-kv">
            <dt className="bt-label">Next</dt>
            <dd className="bt-caution-text">{inst.dueNote}</dd>
          </div>
        ) : (
          <div className="bt-kv">
            <dt className="bt-label">Calibration due</dt>
            <dd className={inst.health === 'due-soon' ? 'bt-caution-text' : undefined}>
              {inst.health === 'due-soon' ? `${dayYear(inst.calibrationDue)}, in ${days(now, inst.calibrationDue)} days` : dayYear(inst.calibrationDue)}
            </dd>
          </div>
        )}
      </dl>

      <footer className="bt-itag__foot">
        {inst.health === 'out-of-tolerance' ? (
          <Button variant="primary" block onClick={onOpen}>Review {affectedRuns} affected runs</Button>
        ) : inst.health === 'overdue' ? (
          <Button variant="secondary" block icon="wrench" onClick={onOpen}>Request calibration</Button>
        ) : inst.health === 'due-soon' ? (
          <Button variant="secondary" block icon="check" onClick={onOpen}>{inst.dueNote ? 'Record check' : 'Request calibration'}</Button>
        ) : (
          <Button variant="quiet" block icon="calendar" onClick={onOpen}>Book {inst.id}</Button>
        )}
      </footer>
    </article>
  );
}
