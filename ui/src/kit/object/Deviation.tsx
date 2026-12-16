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
          <p className="bt-label bt-signal-text">{reason ?? 'Creation failed. Check the destination and try again.'}</p>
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
            {onRetry ? <Button variant="secondary" onClick={onRetry} pending={retryPending} pendingLabel="Retrying">Retry</Button> : <span className="bt-label bt-signal-text">Failed</span>}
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
        <p className="bt-strong">{done === runs.length ? 'All listed runs have a decision' : `${done} of ${runs.length} decisions recorded`}</p>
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

/** The tolerance interval is centered on zero. The scale expands far enough to include
 * the signed reading. Vertical marks at the two limits are distinct from the pointer. */
export function ErrorScale({ error, limit }: { error: number; limit: number }) {
  const bound = Math.abs(limit);
  const extent = Math.max(bound * 1.85, Math.abs(error) * 1.18) || 1;
  const width = 164 * bound / extent;
  const x = 172 + 164 * error / extent;
  return (
    <svg className="af-error-scale" viewBox="0 0 344 54" aria-hidden="true">
      <rect x={172-width} width={width * 2} y={18} height={26} fill="var(--bt-inset)" />
      <path d="M8 31H336" stroke="var(--bt-edge)" />
      {Array.from({length:41}, (_,i) => (
        <path key={i} d={`M${8 + i*8.2} 31v${i%5 ? 4 : 9}`} stroke="var(--bt-edge)" />
      ))}
      <path d="M172 21V44" stroke="var(--bt-text)" />
      <path d={`M${172-width+5} 18h-5v26h5 M${172+width-5} 18h5v26h-5`} fill="none" stroke="var(--bt-text)" strokeWidth="2" />
      <g transform={`translate(${x} 0)`} fill="var(--bt-signal)">
        <path d="M-7 2H7L0 13Z" />
        <path d="M0 11V49" stroke="var(--bt-signal)" strokeWidth="3" />
        <circle r="4" cy="31" />
      </g>
    </svg>
  );
}

/** A slot for each affected run. Empty slots stay open above the rule until a
 * decision is recorded. Numeric progress is displayed next to the slots. */
export function DecisionTicks({ runs }: { runs: { disposition: Disposition | null }[] }) {
  return (
    <span className="af-decision-ticks" aria-hidden="true">
      {runs.map((r,i) => <span key={i} data-state={r.disposition ? 'done' : 'open'} />)}
    </span>
  );
}
