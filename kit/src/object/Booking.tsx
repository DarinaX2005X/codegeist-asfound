/*
  The booking calendar is the same time axis as the evidence trace: one row per instrument,
  time left to right. A booking is a slot of label stock on that row. A locked instrument's
  row is hatched in the signal and says why; an attempt to book it is refused at the slot.
*/
import type { ReactNode } from 'react';
import type { Booking } from '../data/sample';
import { initials } from '../components/display';
import { Icon } from '../components/Icon';
import { Button } from '../components/controls';
import { StateSign } from '../components/display';
import { clock, t } from './time';

export type SlotState = 'booked' | 'mine' | 'selected' | 'draft' | 'refused';

export function Slot({ b, state = 'booked', style, onClick }: { b: Pick<Booking, 'start' | 'end' | 'person' | 'method'>; state?: SlotState; style?: React.CSSProperties; onClick?: () => void }) {
  const label = state === 'draft' || state === 'refused' ? 'New booking' : state === 'mine' || state === 'selected' ? 'You' : b.person;
  return (
    <button type="button" className={`bt-slot bt-slot--${state}`} style={style} onClick={onClick} aria-pressed={state === 'selected'}>
      <span className="bt-slot__who">
        {state === 'refused' ? <StateSign kind="locked" size={14} /> : state === 'draft' ? <Icon name="plus" size={14} /> : <span className="bt-slot__init" aria-hidden="true">{initials(b.person)}</span>}
        <span>{label}</span>
      </span>
      <span className="bt-slot__line">
        <span className="bt-slot__time">{clock(b.start)}–{clock(b.end)}</span>
        <span className="bt-slot__method">{b.method}</span>
      </span>
    </button>
  );
}

export interface Row {
  id: string;
  model: string;
  locked?: { since: string; reason: string };
  bookings: { b: Booking; state: SlotState }[];
  extra?: ReactNode;
}

export function Timeline({ day, from = 7, to = 20, rows }: { day: string; from?: number; to?: number; rows: Row[] }) {
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const x0 = t(`${day}T${String(from).padStart(2, '0')}:00`);
  const x1 = t(`${day}T${String(to).padStart(2, '0')}:00`);
  const pct = (iso: string) => ((t(iso) - x0) / (x1 - x0)) * 100;
  return (
    <div className="bt-timeline" role="grid" aria-label={`Bookings on ${day}`}>
      <div className="bt-timeline__hours" aria-hidden="true">
        <span />
        <div className="bt-timeline__scale">
          {hours.map((h) => (
            <span key={h} style={{ left: `${((h - from) / (to - from)) * 100}%` }}>{String(h).padStart(2, '0')}:00</span>
          ))}
        </div>
      </div>
      {rows.map((r) => (
        <div className="bt-timeline__row" role="row" key={r.id}>
          <div className="bt-timeline__inst" role="rowheader">
            <span className="bt-tag">{r.id}</span>
            <span className="bt-label">{r.model}</span>
          </div>
          <div className={`bt-timeline__lane ${r.locked ? 'is-locked' : ''}`} role="gridcell">
            {hours.slice(0, -1).map((h) => (
              <span key={h} className="bt-timeline__hr" style={{ left: `${((h - from) / (to - from)) * 100}%` }} aria-hidden="true" />
            ))}
            {r.locked ? (
              <span className="bt-timeline__lock">
                <Icon name="lock" size={16} />
                {r.locked.reason}
              </span>
            ) : null}
            {r.bookings.map(({ b, state }) => (
              <Slot key={b.id} b={b} state={state} style={{ left: `${pct(b.start)}%`, width: `${pct(b.end) - pct(b.start)}%` }} />
            ))}
            {r.extra}
          </div>
        </div>
      ))}
    </div>
  );
}

/* The refusal stands at the slot the person tried to take, says why and offers a real way on. */
export function Refusal({
  title, children, primary, secondary, tone = 'signal',
}: { title: ReactNode; children: ReactNode; primary?: ReactNode; secondary?: ReactNode; tone?: 'signal' | 'caution' }) {
  return (
    <div className={`bt-refusal bt-refusal--${tone}`} role="alert">
      <div className="bt-refusal__head">
        <StateSign kind={tone === 'signal' ? 'locked' : 'overdue'} size={20} />
        <p className="bt-strong">{title}</p>
      </div>
      <div className="bt-body bt-quiet">{children}</div>
      {primary || secondary ? <div className="bt-refusal__actions">{primary}{secondary}</div> : null}
    </div>
  );
}

export function RefusalExample() {
  return (
    <Refusal
      title="HPLC-3 can’t be booked"
      primary={<Button variant="primary" icon="calendar">Book HPLC-1, 13:00–17:30</Button>}
      secondary={<Button variant="quiet">See deviation DEV-002</Button>}
    >
      Its column oven read 1.4 °C off at 40 °C during calibration on 10 Dec, so it is locked until it is repaired and passes a check.
      HPLC-1 is the same Agilent 1260 and is free for those hours.
    </Refusal>
  );
}
