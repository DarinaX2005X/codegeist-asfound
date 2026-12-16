import { useEffect, useMemo, useState } from 'react';
import { Notice, Skeleton } from '../../kit/components/display';
import { Button, Field, Segmented } from '../../kit/components/controls';
import { Icon } from '../../kit/components/Icon';
import { call } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';
import { labLocal } from '../board/model';
import {
  blocked,
  dayName,
  monday,
  onDate,
  shift,
  toRuns,
  type Asset,
  type Choices,
  type Run,
  type Schedule,
} from './model';
import { Finder } from './Finder';
import type { Interval } from './model';
import Reservation from './Reservation';
import './calendar.css';

type Loaded = { data: Schedule; choices: Choices };
type Selection = { asset: Asset; date: string; interval?: Interval; run?: Run };

export default function Calendar({ query }: ScreenProps) {
  const { labId } = useLab();
  const { navigate } = useRouter();
  const [view, setView] = useState('Day');
  const [filter, setFilter] = useState(query.get('instrument') ?? '');
  const [focus, setFocus] = useState(()=>{
    const requested=query.get('date') || '';
    return /^\d{4}-\d{2}-\d{2}$/.test(requested) && Number.isFinite(Date.parse(requested)) && shift(requested,0)===requested?requested:'';
  });
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [selection, choose] = useState<Selection>();
  const today = labLocal(new Date().toISOString(), loaded?.data.timeZone ?? 'UTC').slice(0, 10);
  const [instant, setInstant] = useState(() => new Date().toISOString());
  useEffect(() => {
    const t = setInterval(() => setInstant(new Date().toISOString()), 30000);
    return () => clearInterval(t);
  }, []);
  const date = focus || today;
  const week = monday(date);
  const day = view === 'Day';
  const dates = day ? [date] : Array.from({ length: 7 }, (_, i) => shift(week, i));
  useEffect(() => {
    let read = true;
    setBusy(true);
    setError('');
    Promise.all([
      call<Schedule>('bookings.range', { labId, from: week + 'T00:00', to: shift(week, 7) + 'T00:00' }),
      call<Choices>('bookings.options', { labId }),
    ]).then(([s, c]) => {
      if (!read) return;
      if (!s.ok) setError(s.error.message);
      else if (!c.ok) setError(c.error.message);
      else setLoaded({ data: s.data, choices: c.data });
      setBusy(false);
    });
    return () => {
      read = false;
    };
  }, [week, labId, retry]);
  const byAsset = useMemo(() => (loaded ? toRuns(loaded.data, loaded.choices) : new Map<string, Run[]>()), [loaded]);
  const reload = () => setRetry((x) => x + 1);
  if (error)
    return (
      <Notice tone="caution" title="Could not open bookings" action={<Button onClick={reload}>Try again</Button>}>
        {error}
      </Notice>
    );
  if (!loaded)
    return (
      <div className="bt-shell__loading" aria-busy="true">
        <Skeleton w="30%" h={28} />
        <Skeleton h={240} />
      </div>
    );
  const { data, choices } = loaded;
  const assets = data.instruments
    .filter((a) => [a.id, a.name, a.model, a.location].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const change = (date: string) => {
    setFocus(date);
    setMessage('');
  };
  const go = (n: number) => change(shift(date, n * (day ? 1 : 7)));
  const newRun = (asset: Asset, date: string) => choose({ asset, date });
  const displaced = assets.flatMap((asset) =>
    (byAsset.get(asset.id) ?? [])
      .filter((r) => r.displacedByDeviationId && (!day || onDate([r], date).length))
      .map((run) => ({ run, asset })),
  );
  return (
    <section className="af-cal" aria-label="Bookings">
      <header className="af-cal-actions">
        <div>
          <h1 className="bt-title">Bookings</h1>
          <p className="bt-body bt-quiet">
            {day ? dayName(date, true) : dayName(week, true) + ' – ' + dayName(dates[6], true)}{' '}
            {dates.at(-1)!.slice(0, 4)} in {data.timeZone}
          </p>
        </div>
        <div className="af-cal-nav">
          <Button aria-label={'Previous ' + view.toLowerCase()} onClick={() => go(-1)}>
            <Icon name="chevron" size={18} />
          </Button>
          <Button onClick={() => change(today)}>Today</Button>
          <Button aria-label={'Next ' + view.toLowerCase()} onClick={() => go(1)}>
            <Icon name="chevron" size={18} />
          </Button>
          <Segmented
            label="Time span"
            options={['Day', 'Week'].map((value) => ({ value, label: value }))}
            value={view}
            onChange={setView}
          />
        </div>
      </header>
      <div className="af-cal-actions af-search">
        <div className="af-cal-nav">
          <Field
            label="Instrument"
            type="search"
            placeholder="ID, model or location"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {filter && (
            <Button variant="quiet" onClick={() => setFilter('')}>
              Show all
            </Button>
          )}
        </div>
        <Button
          icon="calendar"
          variant="primary"
          disabled={busy || !assets.some((a) => a.bookable)}
          onClick={() => newRun(assets.find((a) => a.bookable)!, date)}
        >
          New booking
        </Button>
      </div>
      {message && (
        <div role="status">
          <Notice
            title={message}
            action={
              <Button variant="quiet" onClick={() => setMessage('')}>
                Dismiss
              </Button>
            }
          >
            {null}
          </Notice>
        </div>
      )}
      {!!displaced.length && (
        <Notice tone="signal" title="Bookings displaced by a lock">
          {displaced.map(({ asset, run }) => (
            <Button key={run.id} onClick={() => choose({ date, asset, run })}>
              {asset.id} {run.localStart.replace('T', ' ')} for {run.owner}
            </Button>
          ))}
        </Notice>
      )}
      {busy ? (
        <Skeleton h={244} />
      ) : !data.instruments.length ? (
        <Notice
          title="No instruments yet"
          action={<Button onClick={() => navigate('/board')}>Open instruments</Button>}
        >
          Load the sample lab or add instruments to begin booking.
        </Notice>
      ) : !assets.length ? (
        <Notice title="No matching instruments" action={<Button onClick={() => setFilter('')}>Clear search</Button>}>
          Try another ID, model or location.
        </Notice>
      ) : day ? (
        <Finder {...{ assets, date, today, byAsset, change, choose }} now={labLocal(instant, data.timeZone)} />
      ) : (
        <div className="af-log af-log-week">
          <div className="af-log-head">
            <strong>Instrument</strong>
            {dates.map((d) => (
              <button
                type="button"
                key={d}
                aria-current={d === today ? 'date' : undefined}
                onClick={() => {
                  change(d);
                  setView('Day');
                }}
              >
                {day ? dayName(d, true) : dayName(d)}
              </button>
            ))}
          </div>
          {assets.map((asset) => {
            const runs = byAsset.get(asset.id) ?? [];
            const reason = blocked(asset, today);
            const fullLock = reason && !dates.some((d) => onDate(runs, d).length);
            return (
              <div className="af-log-row" key={asset.id}>
                <button
                  className="af-instrument"
                  onClick={() => navigate('/instrument/' + encodeURIComponent(asset.id))}
                >
                  <strong>{asset.id}</strong>
                  <span>{asset.location}</span>
                  {reason && !fullLock && (
                    <span className="af-lock">
                      <Icon name="lock" size={14} /> {reason}
                    </span>
                  )}
                </button>
                {fullLock ? (
                  <div className="af-blocked af-explain">
                    <span className="af-lock">
                      <Icon name="lock" size={16} /> {reason}
                    </span>
                  </div>
                ) : (
                  dates.map((d) => {
                    const list = onDate(runs, d);
                    const stop = reason || blocked(asset, d);
                    return (
                      <div key={d} className={'af-day ' + (stop ? 'af-blocked' : d === today ? 'af-current' : '')}>
                        {list.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            className={
                              'af-slot ' +
                              (r.displacedByDeviationId ? 'af-displaced' : r.status === 'completed' ? 'af-past' : '')
                            }
                            title={r.owner + ', ' + r.projectKey}
                            onClick={() => choose({ asset, date: d, run: r })}
                          >
                            <b>
                              {r.localStart.slice(0, 10) < d ? '00:00' : r.localStart.slice(-5)}–
                              {r.localEnd.slice(0, 10) > d ? '24:00' : r.localEnd.slice(-5)}
                            </b>
                            <span>{r.projectKey}</span>
                            <span className="bt-visually-hidden">{r.owner}</span>
                            {r.displacedByDeviationId && <strong>Displaced</strong>}
                          </button>
                        ))}
                        {!stop ? (
                          <button
                            className="af-open"
                            type="button"
                            aria-label={'Book ' + asset.id + ' on ' + d}
                            onClick={() => newRun(asset, d)}
                          >
                            <span aria-hidden="true">+</span>
                          </button>
                        ) : (
                          !reason && <span className="af-lock">{stop}</span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      )}
      {selection && (
        <Reservation
          {...selection}
          choices={choices}
          assets={data.instruments}
          zone={data.timeZone}
          runs={byAsset.get(selection.asset.id) ?? []}
          close={() => choose(undefined)}
          saved={({ booking, deduplicated }) => {
            const start = labLocal(booking.start, data.timeZone);
            setMessage(
              booking.instrumentId +
                ' ' +
                (booking.status === 'cancelled'
                  ? 'booking cancelled'
                  : deduplicated
                    ? 'already booked'
                    : booking.status === 'completed'
                      ? 'run logged'
                      : 'booked') +
                ' for ' +
                booking.projectKey +
                ' at ' +
                start.replace('T', ' '),
            );
            if (booking.status !== 'cancelled') setFocus(start.slice(0, 10));
            if (booking.instrumentId !== selection.asset.id) setFilter(booking.instrumentId);
            choose(undefined);
            reload();
          }}
        />
      )}
    </section>
  );
}
