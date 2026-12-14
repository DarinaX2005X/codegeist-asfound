// One instrument on the board: the kit's asset tag (bt-itag) with its live evidence trace, the state with its word, the
// one fact that says why, and the one action that moves it on. The whole tag opens the instrument page.
import { Button } from '../../kit/components/controls';
import { StateWord, type StateKind } from '../../kit/components/display';
import { MiniPoints, MiniTrace } from '../../kit/object/EvidenceTrace';
import { day, dayTime, dayYear } from '../../kit/object/time';
import { Link, useRouter } from '../../app/router';
import { checkName, labLocal, traceOf, type BoardInstrument } from './model';

const STATE: Record<BoardInstrument['health'], { kind: StateKind; word: string; tone: string }> = {
  locked: { kind: 'locked', word: 'Locked', tone: 'out-of-tolerance' },
  out_of_service: { kind: 'locked', word: 'Out of service', tone: 'out-of-tolerance' },
  overdue: { kind: 'overdue', word: 'Calibration overdue', tone: 'overdue' },
  due_soon: { kind: 'due-soon', word: 'Calibration due soon', tone: 'due-soon' },
  pending_result: { kind: 'outside', word: 'Result not recorded', tone: 'in-tolerance' },
  ok: { kind: 'in-tolerance', word: 'In tolerance', tone: 'in-tolerance' },
};

const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const agoDays = (n: number) => (n === 1 ? 'yesterday' : `${n} days ago`);

function Fact({ label, children, tone, stack }: { label: string; children: React.ReactNode; tone?: 'signal' | 'caution'; stack?: boolean }) {
  return (
    <div className={`bt-kv ${stack ? 'bt-kv--stack' : ''}`}>
      <dt className="bt-label">{label}</dt>
      <dd className={tone === 'signal' ? 'bt-signal-text' : tone === 'caution' ? 'bt-caution-text' : undefined}>{children}</dd>
    </div>
  );
}

export function BoardTag({ inst, timeZone, now }: { inst: BoardInstrument; timeZone: string; now: string }) {
  const { navigate } = useRouter();
  const s = STATE[inst.health];
  const traced = traceOf(inst, timeZone);
  const dev = inst.openDeviation;
  const undecided = dev ? dev.affected - dev.decided : 0;
  const lockedSince = inst.health === 'locked' && dev ? labLocal(dev.openedAt, timeZone) : undefined;

  // last good evidence for the traced parameter, else the newest of any parameter
  const lg = (traced && inst.lastGoodEvidence.find((g) => g.parameterKey === traced.source.key && g.measuredAt))
    ?? [...inst.lastGoodEvidence].filter((g) => g.measuredAt).sort((a, b) => b.measuredAt!.localeCompare(a.measuredAt!))[0];
  const lastGood = lg?.measuredAt
    ? `${day(labLocal(lg.measuredAt, timeZone))}, ${checkName(inst, { kind: lg.kind ?? 'check', checkCode: lg.checkCode ?? undefined }).toLowerCase()}`
    : 'None on record';

  let why: React.ReactNode;
  if (inst.health === 'locked' || inst.health === 'out_of_service') {
    why = dev
      ? <Fact label="Locked by" tone="signal">{dev.number}{dev.status === 'opening' ? ', being opened' : ''}</Fact>
      : <Fact label="Reason" tone="signal" stack>{inst.lockReason || (inst.health === 'locked' ? 'Locked without a recorded reason' : 'Taken out of service')}</Fact>;
  } else if (inst.health === 'overdue') {
    why = <Fact label="Calibration was due" tone="caution">{dayYear(inst.calibrationDue)}, {agoDays(-inst.daysToDue)}</Fact>;
  } else if (inst.health === 'pending_result' && inst.pendingVisit) {
    why = <Fact label="Calibration visit">{dayTime(labLocal(inst.pendingVisit.measuredAt, timeZone))}</Fact>;
  } else if (inst.health === 'due_soon') {
    why = <Fact label="Calibration due" tone="caution">{dayYear(inst.calibrationDue)}, {inDays(inst.daysToDue)}</Fact>;
  } else {
    why = <Fact label="Calibration due">{dayYear(inst.calibrationDue)}</Fact>;
  }
  const maint = inst.maintenance && inst.maintenance.state !== 'ok'
    ? <Fact label={inst.maintenance.state === 'overdue' ? 'Service was due' : 'Service due'} tone="caution">
        {dayYear(inst.maintenance.due)}, {inst.maintenance.daysToDue < 0 ? agoDays(-inst.maintenance.daysToDue) : inDays(inst.maintenance.daysToDue)}
      </Fact>
    : null;

  let action: React.ReactNode;
  if (dev && undecided > 0) {
    action = <Button variant="primary" block onClick={() => navigate(`/deviation/${encodeURIComponent(dev.id)}`)}>Review {undecided} affected {undecided === 1 ? 'run' : 'runs'}</Button>;
  } else if (dev) {
    action = <Button variant="secondary" block icon="page" onClick={() => navigate(`/deviation/${encodeURIComponent(dev.id)}`)}>Open {dev.number}</Button>;
  } else if (inst.health === 'pending_result') {
    action = <Button variant="primary" block icon="check" onClick={() => navigate(`/instrument/${encodeURIComponent(inst.id)}?record=calibration`)}>Record calibration result</Button>;
  } else if (inst.health === 'overdue') {
    action = <Button variant="secondary" block icon="check" onClick={() => navigate(`/instrument/${encodeURIComponent(inst.id)}?record=calibration`)}>Record calibration result</Button>;
  } else if (inst.health === 'locked' || inst.health === 'out_of_service') {
    action = null;
  } else {
    action = <Button variant="quiet" block icon="calendar" onClick={() => navigate(`/calendar?instrument=${encodeURIComponent(inst.id)}`)}>Book {inst.id}</Button>;
  }

  const miniHealth = inst.health === 'locked' && dev ? 'out-of-tolerance' : s.tone;
  return (
    <article className={`bt-itag bt-board__tag bt-board__tag--${inst.health}`} aria-label={`${inst.id}, ${s.word}`}>
      <header className="bt-itag__head">
        <div className="bt-itag__id">
          <h3 className="bt-tag">
            <Link to={`/instrument/${encodeURIComponent(inst.id)}`} className="bt-board__open">{inst.id}</Link>
          </h3>
          <p className="bt-body bt-board__model">{inst.model || inst.name}</p>
        </div>
        <StateWord kind={s.kind}>{s.word}</StateWord>
      </header>

      <figure className="bt-itag__trace">
        <div className="bt-itag__plot">
          {traced ? (
            <>
              <MiniTrace parameter={traced.parameter} evidence={traced.evidence} now={now} due={`${inst.calibrationDue}T00:00`} health={miniHealth} lockedSince={lockedSince} />
              <MiniPoints parameter={traced.parameter} evidence={traced.evidence} now={now} />
            </>
          ) : null}
        </div>
        <figcaption className="bt-label">
          {traced
            ? traced.evidence.length ? `${traced.parameter.label}, last six weeks` : `${traced.parameter.label}, no readings in the last six weeks`
            : 'No calibrated parameters recorded'}
        </figcaption>
      </figure>

      <dl className="bt-itag__facts">
        <Fact label="Last good evidence">{lastGood}</Fact>
        {why}
        {maint}
      </dl>

      {action ? <footer className="bt-itag__foot bt-board__foot">{action}</footer> : <footer className="bt-board__foot bt-board__foot--none" />}
    </article>
  );
}
