/* What a deviation leaves behind: the things it created, read back, and the row of affected
   runs that fills as owners record a disposition. */
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Button } from '../components/controls';

/** 'waiting': queued behind the item being created; no pen, because nothing runs for it yet. */
export type CreatedState = 'created' | 'pending' | 'waiting' | 'failed';

/**
 * One created thing, read back. `href` opens it outside the Forge iframe (new tab). On failure the
 * server's readable `reason` is shown, Retry shows the pen while `retryPending`, and `action` can
 * add a second way on beside Retry (for example "Open Settings").
 */
export function CreatedRow({
  icon, title, detail, keyLabel, href, state, stage, reason, onRetry, retryPending, action,
}: {
  icon: IconName; title: ReactNode; detail?: ReactNode; keyLabel?: string; href?: string; state: CreatedState; stage?: string;
  reason?: ReactNode; onRetry?: () => void; retryPending?: boolean; action?: ReactNode;
}) {
  return (
    <li className={`bt-created bt-created--${state}`}>
      <Icon name={icon} size={20} />
      <div className="bt-created__text">
        <div className="bt-strong">{title}</div>
        {state === 'failed' ? (
          <p className="bt-label bt-signal-text">{reason ?? 'Couldn’t create it. Everything else was created and is safe.'}</p>
        ) : detail ? <p className="bt-label">{detail}</p> : null}
      </div>
      <div className="bt-created__end">
        {state === 'created' ? (
          href ? (
            <a className="bt-key" href={href} target="_blank" rel="noopener noreferrer">{keyLabel}<Icon name="external" size={14} /></a>
          ) : <span className="bt-key">{keyLabel}</span>
        ) : state === 'pending' ? (
          <span className="bt-created__stage bt-label"><span className="bt-btn__pen" aria-hidden="true" />{stage ?? 'Creating'}</span>
        ) : state === 'waiting' ? (
          <span className="bt-created__stage bt-label">{stage ?? 'Next'}</span>
        ) : (
          <span className="bt-created__actions">
            {action}
            <Button variant="secondary" onClick={onRetry} pending={retryPending} pendingLabel="Retrying">Retry</Button>
          </span>
        )}
      </div>
    </li>
  );
}

/** Same values as the domain's Disposition; null means the owner has not decided yet. */
export type Disposition = 'retest' | 'accept' | 'discard';

const dispWord = (d: Disposition | null) =>
  d === null ? 'No decision yet' : { retest: 'Retest', accept: 'Accept with justification', discard: 'Discard result' }[d];

function Glyph({ d }: { d: Disposition | null }) {
  return (
    <svg width="22" height="40" viewBox="0 0 22 40" aria-hidden="true" className={`bt-disp bt-disp--${d ?? 'open'}`}>
      <line x1="4" x2="18" y1="12" y2="12" />
      {d === null ? <line x1="11" x2="11" y1="12" y2="38" /> : null}
      <line x1="4" x2="18" y1="38" y2="38" />
      {d === null ? <circle cx="17" cy="5" r="3.5" className="bt-disp__dot" /> : null}
      {d === 'retest' ? <path d="M7 25a4.5 4.5 0 1 0 1.5-3.4M7 20.5v3.2h3.2" className="bt-disp__mark" /> : null}
      {d === 'accept' ? <path d="M6 25l3.5 3.5L16 21.5" className="bt-disp__mark" /> : null}
      {d === 'discard' ? <path d="M6.5 20.5l9 9M15.5 20.5l-9 9" className="bt-disp__mark" /> : null}
    </svg>
  );
}

/* One bracket per affected run: its dot outside until the owner decides, then the decision's mark.
   With `onSelect` each slot is a button that takes the person to that run's row. */
export function DispositionLedger({ runs, onSelect }: { runs: { id: string; owner: string; d: Disposition | null }[]; onSelect?: (id: string) => void }) {
  const done = runs.filter((r) => r.d !== null).length;
  return (
    <div className="bt-ledger">
      <div className="bt-ledger__head">
        <p className="bt-strong">{done === runs.length ? 'Every affected run has a disposition' : `${done} of ${runs.length} affected runs have a disposition`}</p>
        <p className="bt-label">{done === runs.length ? 'The deviation can be closed' : 'The deviation closes when every run has one'}</p>
      </div>
      <ol className="bt-ledger__row">
        {runs.map((r) => {
          const inner = (
            <>
              <Glyph d={r.d} />
              <span className="bt-ledger__id bt-label">{r.id}</span>
              <span className="bt-visually-hidden">{r.owner}: {dispWord(r.d)}</span>
            </>
          );
          return (
            <li key={r.id} title={`${r.id}, ${r.owner}: ${dispWord(r.d)}`}>
              {onSelect ? (
                <button type="button" className="bt-ledger__slot bt-ledger__slot--button" onClick={() => onSelect(r.id)}>{inner}</button>
              ) : <span className="bt-ledger__slot">{inner}</span>}
            </li>
          );
        })}
      </ol>
      <ul className="bt-ledger__key bt-label" aria-hidden="true">
        {(['retest', 'accept', 'discard'] as const).map((d) => <li key={d}><Glyph d={d} />{dispWord(d)}</li>)}
      </ul>
    </div>
  );
}
