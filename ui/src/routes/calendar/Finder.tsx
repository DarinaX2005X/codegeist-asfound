import { useState } from 'react';
import { Field, Segmented, Button } from '../../kit/components/controls';
import { Icon } from '../../kit/components/Icon';
import { useRouter } from '../../app/router';
import { blocked, dayName, monday, onDate, opening, shift, span, type Asset, type Interval, type Run } from './model';

interface Props {
  assets: Asset[];
  date: string;
  today: string;
  now: string;
  byAsset: Map<string, Run[]>;
  change: (d: string) => void;
  choose: (s: { asset: Asset; date: string; run?: Run; interval?: Interval }) => void;
}

const time = (date: string, s: string) =>
  s.slice(0, 10) < date ? '00:00' : s.slice(0, 10) > date ? '24:00' : s.slice(-5);
const hours = Array.from({ length: 9 }, (_, i) => String(3 * i).padStart(2, '0'));
export function Finder({ assets, date, today, now, byAsset, change, choose }: Props) {
  const { navigate } = useRouter();
  const [from, setFrom] = useState('09:00');
  const [hoursNeeded, setHoursNeeded] = useState('2');
  const week = monday(date);
  const days = Array.from({ length: 7 }, (_, i) => shift(week, i));
  const rows = assets
    .map((asset) => {
      const list = onDate(byAsset.get(asset.id) ?? [], date);
      const reason = blocked(asset, today) || blocked(asset, date);
      const gap = reason ? undefined : opening(date, list, from, Number(hoursNeeded) * 60, now);
      return { asset, list, reason, gap };
    })
    .sort(
      (a, b) => (a.gap?.start || 'z').localeCompare(b.gap?.start || 'z') || Number(!!a.reason) - Number(!!b.reason),
    );
  const n = rows.filter((r) => r.gap).length;
  const past = date < today;
  return (
    <div className="af-finder">
      <div className="af-days">
        {days.map((d) => (
          <button type="button" key={d} aria-pressed={d === date} onClick={() => change(d)}>
            {dayName(d).split(' ')[0]} <strong>{Number(d.slice(-2))}</strong>
          </button>
        ))}
      </div>
      {!past && (
        <div className="af-tools">
          <Field label="Starting from" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          <div className="af-duration">
            <span className="bt-field__label">Length</span>
            <Segmented
              label="Duration"
              value={hoursNeeded}
              options={['1', '2', '4', '8'].map((value) => ({ value, label: value + ' h' }))}
              onChange={setHoursNeeded}
            />
          </div>
          <p aria-live="polite">
            {!from ? (
              'Enter a start time'
            ) : n ? (
              <>
                <strong>
                  {n} of {rows.length}
                </strong>{' '}
                available
              </>
            ) : (
              'Try a shorter slot or another day.'
            )}
          </p>
        </div>
      )}
      <div className="af-dial">
        <div className="af-ruler">
          <span>Instrument</span>
          <div className="af-hourmarks">
            {hours.map((hour) => (
              <span key={hour}>{hour}</span>
            ))}
          </div>
          <span>{past ? 'Run log' : 'First opening'}</span>
        </div>
        {rows.map(({ asset, list, reason, gap }) => {
          const action = () => choose({ asset, date, interval: gap });
          return (
            <div className="af-line" key={asset.id}>
              <button className="af-unit" onClick={() => navigate('/instrument/' + encodeURIComponent(asset.id))}>
                <strong>{asset.id}</strong>
                <span>{asset.location}</span>
              </button>
              <div className="af-row-detail">
                <div className={'af-track ' + (reason && !past ? 'af-blocked' : '')} aria-hidden="true">
                  {list.map((r) => (
                    <span
                      key={r.id}
                      style={span(date, { start: r.localStart, end: r.localEnd })}
                      className={
                        r.displacedByDeviationId ? 'af-lost' : r.status === 'completed' ? 'af-was' : 'af-taken'
                      }
                    />
                  ))}
                  {gap && <span className="af-opening" style={span(date, gap)} />}
                  {date === today && <i style={{ left: span(date, { start: now, end: now }).left }} />}
                </div>
                {reason && !past && <div className="af-reason">{reason}</div>}
                <div className="af-labels">
                  {list.map((r) => (
                    <button title={r.owner} key={r.id} type="button" onClick={() => choose({ asset, date, run: r })}>
                      <b>
                        {time(date, r.localStart)}–{time(date, r.localEnd)}
                      </b>{' '}
                      {r.projectKey} <span className="bt-visually-hidden">{r.owner}</span>
                      {r.displacedByDeviationId && <em> Displaced</em>}
                    </button>
                  ))}
                  {past && !list.length && <small>No runs recorded</small>}
                </div>
              </div>
              <div className="af-offer">
                {reason ? (
                  <Button
                    variant="quiet"
                    icon="lock"
                    onClick={() => navigate('/instrument/' + encodeURIComponent(asset.id))}
                  >
                    Unavailable
                  </Button>
                ) : gap ? (
                  <button
                    type="button"
                    className="af-pick"
                    aria-label={'Book ' + asset.id + ' at ' + gap.start.slice(-5)}
                    onClick={action}
                  >
                    <Icon name="calendar" size={16} />
                    {gap.start.slice(-5)}–{time(date, gap.end)}
                  </button>
                ) : (
                  <Button variant="quiet" onClick={action}>
                    {past ? 'Log run' : 'Other times'}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
