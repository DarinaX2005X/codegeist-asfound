import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

/*
  The state grammar. Every state is the tolerance bracket (the brand mark's I-beam) and
  where the measurement dot sits relative to it:
    in tolerance / cleared  dot on the stem, inside the limits        ink
    out of tolerance / affected  dot outside, above the top limit     signal
    due soon                 stem dotted (evidence ageing), dot inside caution
    overdue                  stem dotted, no dot (no current evidence) caution
    outside window           thin bracket, no dot                      ink-3
    locked / out of service   padlock                                  signal
    result not recorded      solid bracket, an open ring on the stem: ink 2
                             (the reading was taken, its value is not in yet)
  The sign always travels with its word.
*/
export type StateKind = 'in-tolerance' | 'cleared' | 'out-of-tolerance' | 'affected' | 'due-soon' | 'overdue' | 'outside' | 'locked' | 'pending';

const signColor: Record<StateKind, string> = {
  'in-tolerance': 'var(--bt-text)',
  cleared: 'var(--bt-text)',
  'out-of-tolerance': 'var(--bt-signal)',
  affected: 'var(--bt-signal)',
  'due-soon': 'var(--bt-caution)',
  overdue: 'var(--bt-caution)',
  outside: 'var(--bt-text-3)',
  locked: 'var(--bt-signal)',
  pending: 'var(--bt-text-2)',
};

export function StateSign({ kind, size = 16, title }: { kind: StateKind; size?: number; title?: string }) {
  const color = signColor[kind];
  if (kind === 'locked') {
    return <Icon name="lock" size={size} style={{ color, flex: 'none' }} aria-hidden={!title} />;
  }
  const svg = { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': !title, role: title ? 'img' : undefined, style: { color, flex: 'none' as const } };
  if (kind === 'out-of-tolerance' || kind === 'affected') {
    return (
      <svg {...svg}>
        {title ? <title>{title}</title> : null}
        <g fill="currentColor">
          <rect x="1.5" y="7" width="9" height="2" rx="0.4" />
          <rect x="5" y="7" width="2" height="8" />
          <rect x="1.5" y="13" width="9" height="2" rx="0.4" />
          <circle cx="13" cy="3.25" r="2.4" />
        </g>
      </svg>
    );
  }
  if (kind === 'pending') {
    return (
      <svg {...svg}>
        {title ? <title>{title}</title> : null}
        <g fill="currentColor">
          <rect x="3" y="1.5" width="10" height="2" rx="0.4" />
          <rect x="3" y="12.5" width="10" height="2" rx="0.4" />
          <rect x="7" y="1.5" width="2" height="3.6" />
          <rect x="7" y="10.9" width="2" height="3.6" />
        </g>
        <circle cx="8" cy="8" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  const thin = kind === 'outside';
  const dotted = kind === 'due-soon' || kind === 'overdue';
  const ring = kind === 'in-tolerance' || kind === 'cleared' || kind === 'due-soon';
  const t = thin ? 1.25 : 2;
  return (
    <svg {...svg}>
      {title ? <title>{title}</title> : null}
      <g fill="currentColor">
        <rect x="3" y="1.5" width="10" height={t} rx="0.4" />
        <rect x="3" y={14.5 - t} width="10" height={t} rx="0.4" />
        {dotted ? (
          <>
            <rect x="7" y="4.5" width="2" height="1.6" />
            <rect x="7" y="9.9" width="2" height="1.6" />
          </>
        ) : (
          <rect x={8 - t / 2} y="1.5" width={t} height="13" />
        )}
        {ring ? <circle cx="8" cy="8" r="2.6" /> : null}
      </g>
    </svg>
  );
}

export function StateWord({ kind, children }: { kind: StateKind; children: ReactNode }) {
  const tone = kind === 'out-of-tolerance' || kind === 'affected' || kind === 'locked' ? 'signal' : kind === 'due-soon' || kind === 'overdue' ? 'caution' : 'ink';
  return (
    <span className={`bt-state bt-state--${tone}`}>
      <StateSign kind={kind} />
      <span>{children}</span>
    </span>
  );
}

export type FactKind = 'person' | 'method' | 'samples' | 'project' | 'time' | 'date' | 'instrument';
const factIcon: Record<FactKind, IconName> = {
  person: 'person', method: 'method', samples: 'samples', project: 'project', time: 'clock', date: 'calendar', instrument: 'bench',
};

/* A chip names a fact by its own sign. It never grades a state. */
export function FactChip({ kind, children, title }: { kind: FactKind; children: ReactNode; title?: string }) {
  return (
    <span className="bt-fact" title={title}>
      <Icon name={factIcon[kind]} size={16} />
      <span className="bt-fact__text">{children}</span>
    </span>
  );
}

export function initials(name: string) {
  return name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

/* A person is a small label with their initials, the way names are written on a logbook line. */
export function Person({ name, detail, size = 'm' }: { name: string; detail?: ReactNode; size?: 's' | 'm' }) {
  return (
    <span className={`bt-person bt-person--${size}`}>
      <span className="bt-person__tag" aria-hidden="true">{initials(name)}</span>
      <span className="bt-person__text">
        <span className="bt-person__name">{name}</span>
        {detail ? <span className="bt-label">{detail}</span> : null}
      </span>
    </span>
  );
}

export function Notice({ tone = 'ink', title, children, action }: { tone?: 'ink' | 'signal' | 'caution'; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const kind: StateKind = tone === 'signal' ? 'out-of-tolerance' : tone === 'caution' ? 'overdue' : 'in-tolerance';
  return (
    <div className={`bt-notice bt-notice--${tone}`} role={tone === 'ink' ? 'status' : 'alert'}>
      {tone === 'ink' ? <Icon name="info" size={20} /> : <StateSign kind={kind} size={20} />}
      <div className="bt-notice__body">
        <p className="bt-strong">{title}</p>
        {children ? <div className="bt-body bt-quiet">{children}</div> : null}
      </div>
      {action ? <div className="bt-notice__action">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ w = '100%', h = 14 }: { w?: number | string; h?: number }) {
  return <span className="bt-skeleton" style={{ width: w, height: h }} aria-hidden="true" />;
}

export function Labeled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="bt-kv">
      <dt className="bt-label">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
