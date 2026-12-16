import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Field, Select } from '../../kit/components/controls';
import { Notice } from '../../kit/components/display';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import { labLocal } from '../board/model';
import { blocked, defaults, slot, type Asset, type Choices, type Run } from './model';
import type { Booking } from '@domain/types';

type Change = { booking: Booking; deduplicated?: boolean };
type Props = {
  interval?: { start: string; end: string };
  asset: Asset;
  choices: Choices;
  assets: Asset[];
  date: string;
  runs: Run[];
  zone: string;
  run?: Run;
  close: () => void;
  saved: (c: Change) => void;
};
type Alternatives = {
  nextFree?: { start: string; end: string };
  alternatives?: { id: string; name: string; location: string }[];
};

export default function Reservation({ interval, asset, choices, date, runs, run, zone, close, saved, assets }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { labId } = useLab();
  const { navigate } = useRouter();
  const [current, setCurrent] = useState(asset);
  const [period, setPeriod] = useState(() => interval ?? slot(date, runs, labLocal(new Date().toISOString(), zone)));
  const [project, setProject] = useState('');
  const [owner, setOwner] = useState('');
  const [samples, setSamples] = useState('');
  const [method, setMethod] = useState('');
  const [points, setPoints] = useState(() => defaults(asset));
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<AppErrorShape>();
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  const info = error?.details as Alternatives | undefined;
  const free = info?.nextFree;
  const methods = choices.methods.filter((m) =>
    m.requirements.some(
      (r) =>
        current.parameters.some((p) => p.key === r.parameterKey) &&
        (!r.instrumentIds || r.instrumentIds.includes(current.id)),
    ),
  );
  const reason =
    blocked(current, labLocal(new Date().toISOString(), zone).slice(0, 10)) ||
    blocked(current, period.start.slice(0, 10));
  const instrument = () => navigate('/instrument/' + encodeURIComponent(current.id));
  const past = period.end && period.end <= labLocal(new Date().toISOString(), zone);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || (!run && reason)) return;
    if (run && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    const r = run
      ? await call<Change>('bookings.cancel', { labId, id: run.id, expectedVersion: run.rowVersion })
      : await call<Change>('bookings.create', {
          labId,
          instrumentId: current.id,
          ...period,
          projectKey: project.trim(),
          methodId: method,
          samples,
          ownerId: owner || undefined,
          setPoints: Object.fromEntries(Object.entries(points).map(([k, v]) => [k, v === '' ? null : Number(v)])),
        });
    setBusy(false);
    if (r.ok) saved(r.data);
    else setError(r.error);
  }
  return (
    <dialog
      className="af-reserve"
      ref={dialog}
      aria-labelledby="af-r-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={submit} onChange={() => setError(undefined)}>
        <div className="af-cal-actions">
          <h2 className="bt-title" id="af-r-title">
            {run ? run.projectKey : 'Book'} {current.id}
          </h2>
          <Button variant="quiet" icon="close" onClick={close} disabled={busy}>
            Close
          </Button>
        </div>
        <p className="bt-body bt-quiet">
          {current.model} in {current.location}. Times in {zone}.
        </p>
        {run ? (
          <>
            <dl className="af-details">
              {Object.entries({
                Start: run.localStart.replace('T', ' '),
                End: run.localEnd.replace('T', ' '),
                Owner: run.owner,
                Status: run.displacedByDeviationId ? 'Displaced' : run.status === 'completed' ? 'Completed' : 'Booked',
                Method: run.methodId || 'Not recorded',
                Samples: run.samples.join(', ') || 'None recorded',
                ...Object.fromEntries(
                  current.parameters
                    .filter((p) => run.setPoints[p.key] != null)
                    .map((p) => [p.label, run.setPoints[p.key] + ' ' + (p.setPointUnit ?? p.unit)]),
                ),
                ...(run.notes ? { Notes: run.notes } : {}),
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {run.displacedByDeviationId && (
              <Button onClick={() => navigate('/deviation/' + encodeURIComponent(run.displacedByDeviationId!))}>
                View deviation
              </Button>
            )}
            {run.status === 'booked' && !confirm && (
              <Button onClick={() => setConfirm(true)} variant="secondary">
                Cancel booking
              </Button>
            )}
            {confirm && (
              <Notice tone="caution" title="Release this slot?">
                This will cancel the booking for {run.owner}.
              </Notice>
            )}
          </>
        ) : (
          <>
            <fieldset disabled={busy} className="af-inputs">
              <div className="af-span">
                <Select
                  label="Instrument"
                  value={current.id}
                  onChange={(id) => {
                    const other = assets.find((a) => a.id === id);
                    if (other && other.id !== current.id) {
                      setCurrent(other);
                      setPoints(defaults(other));
                      setMethod('');
                      setError(undefined);
                    }
                  }}
                  options={assets.map((a) => ({
                    value: a.id,
                    label: a.id,
                    detail: a.location + (a.bookable ? '' : ' (unavailable)'),
                  }))}
                />
              </div>
              <Field
                label="Start"
                type="datetime-local"
                required
                value={period.start}
                onChange={(e) => setPeriod({ ...period, start: e.target.value })}
              />
              <Field
                label="End"
                type="datetime-local"
                required
                value={period.end}
                onChange={(e) => setPeriod({ ...period, end: e.target.value })}
              />
              <Field
                label="Project code"
                list="af-projects"
                required
                maxLength={32}
                placeholder="e.g. STAB"
                value={project}
                onChange={(e) => setProject(e.target.value)}
              />
              <datalist id="af-projects">
                {choices.projects.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </datalist>
              <Select
                label="Owner"
                value={owner}
                onChange={setOwner}
                options={[
                  { value: '', label: 'Me' },
                  ...choices.people.filter((p) => p.id !== choices.me).map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
              <div className="af-span">
                <Select
                  label="Method"
                  value={method}
                  onChange={(id) => {
                    setMethod(id);
                    setPoints(
                      defaults(
                        current,
                        methods.find((m) => m.id === id),
                      ),
                    );
                    setError(undefined);
                  }}
                  options={[
                    { value: '', label: 'No method recorded' },
                    ...methods.map((m) => ({ value: m.id, label: m.id, detail: m.name })),
                  ]}
                />
              </div>
              {!!current.parameters.length && (
                <details className="af-span">
                  <summary>Set points ({Object.values(points).filter(Boolean).length} recorded)</summary>
                  <div className="af-inputs">
                    {current.parameters.map((p) => (
                      <Field
                        key={p.key}
                        type="number"
                        step="any"
                        label={p.label}
                        unit={p.setPointUnit ?? p.unit}
                        value={points[p.key] ?? ''}
                        placeholder="Unknown"
                        onChange={(e) => setPoints({ ...points, [p.key]: e.target.value })}
                      />
                    ))}
                  </div>
                </details>
              )}
              <Field
                className="af-span"
                label="Sample IDs (optional)"
                placeholder="Separate IDs with commas"
                value={samples}
                onChange={(e) => setSamples(e.target.value)}
              />
            </fieldset>
            {reason ? (
              <Notice
                tone="signal"
                title="Unavailable for this date"
                action={<Button onClick={instrument}>View instrument</Button>}
              >
                {reason}
              </Notice>
            ) : past ? (
              <Notice tone="caution" title="This time is in the past">
                The run will go into the completed log. Completed runs cannot be cancelled.
              </Notice>
            ) : null}
          </>
        )}
        {error && (
          <div role="alert" ref={alert}>
            <Notice tone="signal" title={run ? 'Booking unchanged' : 'Slot not reserved'}>
              {error.message}
            </Notice>
            {free && (
              <Button
                onClick={() => {
                  setPeriod({ start: labLocal(free.start, zone), end: labLocal(free.end, zone) });
                  setError(undefined);
                }}
              >
                Use next free slot
              </Button>
            )}
            {info?.alternatives?.map((a) => (
              <Button
                key={a.id}
                onClick={() => {
                  const other = assets.find((i) => i.id === a.id);
                  if (other) {
                    setCurrent(other);
                    setPoints(defaults(other));
                    setMethod('');
                    setError(undefined);
                  }
                }}
              >
                Review {a.id} in {a.location}
              </Button>
            ))}
          </div>
        )}
        <div className="af-cal-actions">
          <Button variant="quiet" disabled={busy} onClick={close}>
            {run ? 'Back to bookings' : 'Discard'}
          </Button>
          {(!run || confirm) && (
            <Button
              type="submit"
              disabled={busy || (!run && !!reason)}
              pending={busy}
              pendingLabel="Saving"
              variant={run ? 'danger' : 'primary'}
            >
              {run ? 'Confirm cancellation' : past ? 'Log completed run' : 'Book instrument'}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
