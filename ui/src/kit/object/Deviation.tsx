/* What a deviation leaves behind: the things it created, read back, and the row of affected
   runs that fills as owners record a disposition. */
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Button } from '../components/controls';

export type CreatedState = 'created' | 'pending' | 'failed';

export function CreatedRow({
  icon, title, detail, keyLabel, state, stage, onRetry,
}: { icon: IconName; title: ReactNode; detail?: ReactNode; keyLabel?: string; state: CreatedState; stage?: string; onRetry?: () => void }) {
  return (
    <li className={`bt-created bt-created--${state}`}>
      <Icon name={icon} size={20} />
      <div className="bt-created__text">
        <div className="bt-strong">{title}</div>
        {state === 'failed' ? (
          <p className="bt-label bt-signal-text">Couldn’t create it. Everything else was created and is safe.</p>
        ) : detail ? <p className="bt-label">{detail}</p> : null}
      </div>
      <div className="bt-created__end">
        {state === 'created' ? (
          <a className="bt-key" href="#open">{keyLabel}<Icon name="external" size={14} /></a>
        ) : state === 'pending' ? (
          <span className="bt-created__stage bt-label"><span className="bt-btn__pen" aria-hidden="true" />{stage ?? 'Creating'}</span>
        ) : (
          <Button variant="secondary" onClick={onRetry}>Retry</Button>
        )}
      </div>
    </li>
  );
}

export type Disposition = 'open' | 'retest' | 'accept' | 'discard';

const dispWord: Record<Disposition, string> = { open: 'No decision yet', retest: 'Retest', accept: 'Accept with justification', discard: 'Discard result' };

function Glyph({ d }: { d: Disposition }) {
  return (
    <svg width="22" height="40" viewBox="0 0 22 40" aria-hidden="true" className={`bt-disp bt-disp--${d}`}>
      <line x1="4" x2="18" y1="12" y2="12" />
      {d === 'open' ? <line x1="11" x2="11" y1="12" y2="38" /> : null}
      <line x1="4" x2="18" y1="38" y2="38" />
      {d === 'open' ? <circle cx="17" cy="5" r="3.5" className="bt-disp__dot" /> : null}
      {d === 'retest' ? <path d="M7 25a4.5 4.5 0 1 0 1.5-3.4M7 20.5v3.2h3.2" className="bt-disp__mark" /> : null}
      {d === 'accept' ? <path d="M6 25l3.5 3.5L16 21.5" className="bt-disp__mark" /> : null}
      {d === 'discard' ? <path d="M6.5 20.5l9 9M15.5 20.5l-9 9" className="bt-disp__mark" /> : null}
    </svg>
  );
}

/* One bracket per affected run: its dot outside until the owner decides, then the decision's mark. */
export function DispositionLedger({ runs }: { runs: { id: string; owner: string; d: Disposition }[] }) {
  const done = runs.filter((r) => r.d !== 'open').length;
  return (
    <div className="bt-ledger">
      <div className="bt-ledger__head">
        <p className="bt-strong">{done === runs.length ? 'Every affected run has a disposition' : `${done} of ${runs.length} affected runs have a disposition`}</p>
        <p className="bt-label">{done === runs.length ? 'The deviation can be closed' : 'The deviation closes when every run has one'}</p>
      </div>
      <ol className="bt-ledger__row">
        {runs.map((r) => (
          <li key={r.id} className="bt-ledger__slot" title={`${r.id}, ${r.owner}: ${dispWord[r.d]}`}>
            <Glyph d={r.d} />
            <span className="bt-ledger__id bt-label">{r.id}</span>
            <span className="bt-visually-hidden">{r.owner}: {dispWord[r.d]}</span>
          </li>
        ))}
      </ol>
      <ul className="bt-ledger__key bt-label" aria-hidden="true">
        {(['retest', 'accept', 'discard'] as const).map((d) => <li key={d}><Glyph d={d} />{dispWord[d]}</li>)}
      </ul>
    </div>
  );
}
