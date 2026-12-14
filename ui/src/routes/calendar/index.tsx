// Booking calendar. Owner: 03.3 (scaffold version: real empty state for the coming week).
import { useEffect, useState } from 'react';
import { Notice, Skeleton } from '../../kit/components/display';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import type { ScreenProps } from '../../app/App';

export default function Calendar(_props: ScreenProps) {
  const { labId } = useLab();
  const [state, setState] = useState<{ loading: boolean; bookings: number; error: AppErrorShape | null }>({ loading: true, bookings: 0, error: null });

  useEffect(() => {
    const from = new Date();
    const to = new Date(from.getTime() + 7 * 86400e3);
    let live = true;
    call<{ bookings: unknown[] }>('bookings.range', { labId, from: from.toISOString(), to: to.toISOString() }).then((r) => {
      if (live) setState(r.ok ? { loading: false, bookings: r.data.bookings.length, error: null } : { loading: false, bookings: 0, error: r.error });
    });
    return () => { live = false; };
  }, [labId]);

  if (state.loading) return <div className="bt-shell__loading" aria-busy="true"><Skeleton w="30%" h={28} /><Skeleton h={160} /></div>;
  return (
    <section className="bt-empty" aria-labelledby="cal-title">
      <h1 id="cal-title" className="bt-title">Bookings</h1>
      {state.error ? <Notice tone="caution" title="The calendar could not load">{state.error.message}</Notice>
        : state.bookings === 0 ? <Notice title="Nothing booked this week">Bookings appear here on each instrument's row once instruments exist.</Notice> : null}
    </section>
  );
}
