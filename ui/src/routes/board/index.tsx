// Health board (03.2): what the lab opens every day. In five seconds it says which instruments cannot be used today and
// why, and which can; each instrument is the kit's asset tag with its live evidence trace; one click opens its page.
// Filters by kind and location (and a find field) hold a 70-instrument lab. An empty lab leads to the sample lab,
// import or site setup.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Field, Select } from '../../kit/components/controls';
import { Notice, Skeleton } from '../../kit/components/display';
import { Icon } from '../../kit/components/Icon';
import { call, type AppErrorShape, type Result } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';
import { BoardTag } from './BoardTag';
import { applyFilters, filterOptions, isBlocked, labLocal, NO_FILTERS, sortForToday, type BoardResult, type Filters } from './model';
import './board.css';

const standalone = () => import.meta.env.DEV && window.top === window;

async function fetchBoard(labId: string): Promise<Result<BoardResult>> {
  if (standalone()) return (await import('./dev-sample')).devBoard(labId);
  return call<BoardResult>('board.list', { labId });
}
async function loadSampleLab(): Promise<Result<unknown>> {
  if (standalone()) return (await import('./dev-sample')).devLoadSample();
  return call('lab.loadSample', { labId: 'sample' });
}

const FILTER_KEY = (lab: string) => `asfound.board.filters.${lab}`;
function readFilters(lab: string): Filters {
  try { return { ...NO_FILTERS, ...JSON.parse(sessionStorage.getItem(FILTER_KEY(lab)) ?? '{}') }; } catch { return NO_FILTERS; }
}

const longDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const noun = (n: number) => (n === 1 ? 'instrument' : 'instruments');

type State = { phase: 'loading' } | { phase: 'error'; error: AppErrorShape } | { phase: 'ready'; board: BoardResult };

export default function Board(_props: ScreenProps) {
  const { labId, setLabId, info, refresh } = useLab();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [filters, setFiltersState] = useState<Filters>(() => readFilters(labId));
  const [loadingSample, setLoadingSample] = useState(false);
  const [sampleError, setSampleError] = useState<AppErrorShape | null>(null);

  const load = useCallback(async () => {
    setState((s) => (s.phase === 'ready' ? s : { phase: 'loading' }));
    const r = await fetchBoard(labId);
    if (r.ok) setState({ phase: 'ready', board: r.data });
    else if (r.error.code === 'not_found') setState({ phase: 'ready', board: { labId, isSample: labId === 'sample', timeZone: 'UTC', today: new Date().toISOString().slice(0, 10), reminderLeadDays: 14, instruments: [], counts: {} as BoardResult['counts'] } });
    else setState({ phase: 'error', error: r.error });
  }, [labId]);

  useEffect(() => { setFiltersState(readFilters(labId)); void load(); }, [labId, load]);

  const setFilters = (f: Filters) => {
    setFiltersState(f);
    try { sessionStorage.setItem(FILTER_KEY(labId), JSON.stringify(f)); } catch { /* private mode: filters last for this visit */ }
  };

  const loadSample = async () => {
    setSampleError(null);
    setLoadingSample(true);
    const r = await loadSampleLab();
    setLoadingSample(false);
    if (!r.ok) { setSampleError(r.error); return; }
    setLabId('sample');
    await refresh();
  };

  if (state.phase === 'loading') return <BoardSkeleton />;
  if (state.phase === 'error') {
    return (
      <section className="bt-board" aria-labelledby="board-title">
        <h1 id="board-title" className="bt-title">Instruments</h1>
        <Notice tone="caution" title="The board could not load" action={<Button onClick={() => void load()}>Try again</Button>}>
          {state.error.message}
        </Notice>
      </section>
    );
  }

  const { board } = state;
  if (board.instruments.length === 0) {
    const settings = (info?.settings ?? null) as { jiraProjectKey?: string } | null;
    return (
      <EmptyLab
        isSample={labId === 'sample'}
        sampleLoaded={labId !== 'sample' && !!info?.sampleLoaded}
        needsSetup={!!info && !settings?.jiraProjectKey}
        loadingSample={loadingSample}
        sampleError={sampleError}
        onLoadSample={loadSample}
        onOpenSample={() => setLabId('sample')}
      />
    );
  }
  return <Filled board={board} filters={filters} setFilters={setFilters} labName={(info?.lab as { name?: string } | undefined)?.name} />;
}

function Filled({ board, filters, setFilters, labName }: { board: BoardResult; filters: Filters; setFilters: (f: Filters) => void; labName?: string }) {
  const now = useMemo(() => labLocal(new Date().toISOString(), board.timeZone), [board.timeZone]);
  const all = useMemo(() => sortForToday(board.instruments), [board.instruments]);
  const shown = useMemo(() => applyFilters(all, filters), [all, filters]);
  const options = useMemo(() => filterOptions(all, filters), [all, filters]);
  const blocked = shown.filter(isBlocked);
  const usable = shown.filter((i) => !isBlocked(i));
  const hiddenBlocked = all.filter(isBlocked).length - blocked.length;
  const filtered = filters.kind !== 'all' || filters.location !== 'all' || filters.text.trim() !== '';
  const clear = () => setFilters({ ...filters, kind: 'all', location: 'all', text: '' });

  return (
    <section className="bt-board" aria-labelledby="board-title">
      <header className="bt-board__head">
        <div className="bt-board__titles">
          <h1 id="board-title" className="bt-title">Instruments</h1>
          <p className="bt-body bt-quiet">{longDay(board.today)}{labName ? ` in ${labName}` : ''}</p>
        </div>
        <div className="bt-board__filters" role="search" aria-label="Filter instruments">
          <Field
            className="bt-board__find"
            label="Find"
            placeholder="ID, model or serial"
            value={filters.text}
            onChange={(e) => setFilters({ ...filters, text: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Escape') setFilters({ ...filters, text: '' }); }}
          />
          <Select label="Kind" options={options.kinds} value={filters.kind} onChange={(v) => setFilters({ ...filters, kind: v })} />
          <Select label="Location" options={options.locations} value={filters.location} onChange={(v) => setFilters({ ...filters, location: v })} />
        </div>
      </header>

      <p className="bt-visually-hidden" aria-live="polite">
        {blocked.length} {noun(blocked.length)} cannot be used today, {usable.length} can be used{filtered ? ', with the filters applied' : ''}.
      </p>

      {shown.length === 0 ? (
        <div className="bt-board__none">
          <Icon name="search" size={20} />
          <div>
            <p className="bt-strong">No instrument matches these filters</p>
            <p className="bt-body bt-quiet">The lab has {all.length} {noun(all.length)}. Clear the filters to see all of them.</p>
          </div>
          <Button onClick={clear}>Clear filters</Button>
        </div>
      ) : null}

      {blocked.length ? (
        <section className="bt-board__band bt-board__band--blocked" aria-labelledby="band-blocked">
          <div className="bt-board__bandhead">
            <h2 id="band-blocked" className="bt-heading">{blocked.length} {noun(blocked.length)} cannot be used today</h2>
            <p className="bt-body bt-quiet">Bookings on them are refused until the reason on the tag is cleared.</p>
          </div>
          <div className="bt-board__grid">
            {blocked.map((i) => <BoardTag key={i.id} inst={i} timeZone={board.timeZone} now={now} />)}
          </div>
        </section>
      ) : shown.length && !filtered ? (
        <p className="bt-board__allclear bt-body"><Icon name="check" size={20} />Every instrument can be used today.</p>
      ) : null}

      {hiddenBlocked > 0 ? (
        <p className="bt-board__hidden bt-body">
          {hiddenBlocked} more {noun(hiddenBlocked)} that cannot be used today {hiddenBlocked === 1 ? 'is' : 'are'} outside these filters.
          <Button variant="quiet" onClick={clear}>Show all instruments</Button>
        </p>
      ) : null}

      {usable.length ? (
        <section className="bt-board__band" aria-labelledby="band-usable">
          <div className="bt-board__bandhead">
            <h2 id="band-usable" className="bt-heading">{usable.length} {noun(usable.length)} can be used today</h2>
            {usable.some((i) => i.health !== 'ok') ? (
              <p className="bt-body bt-quiet">The ones that need something from you soon come first.</p>
            ) : null}
          </div>
          <div className="bt-board__grid">
            {usable.map((i) => <BoardTag key={i.id} inst={i} timeZone={board.timeZone} now={now} />)}
          </div>
        </section>
      ) : null}
    </section>
  );
}

function EmptyLab({
  isSample, sampleLoaded, needsSetup, loadingSample, sampleError, onLoadSample, onOpenSample,
}: {
  isSample: boolean; sampleLoaded: boolean; needsSetup: boolean; loadingSample: boolean; sampleError: AppErrorShape | null;
  onLoadSample: () => void; onOpenSample: () => void;
}) {
  const { navigate } = useRouter();
  return (
    <section className="bt-board bt-board--empty" aria-labelledby="board-title">
      <div className="bt-board__start">
        <h1 id="board-title" className="bt-title">{isSample ? 'The sample lab is not loaded' : 'Your lab has no instruments yet'}</h1>
        <p className="bt-body bt-quiet bt-board__lede">
          Each instrument appears here as its tag with the last six weeks of checks and calibrations. Asfound refuses bookings on the ones
          that cannot be used and, when a calibration fails, finds the runs it touched.
        </p>
        <div className="bt-board__actions">
          {sampleLoaded ? (
            <Button variant="primary" size="l" icon="bench" onClick={onOpenSample}>Open the sample lab</Button>
          ) : (
            <Button variant="primary" size="l" icon="bench" pending={loadingSample} pendingLabel="Loading the sample lab" onClick={onLoadSample}>Load sample lab</Button>
          )}
          <Button variant="secondary" size="l" icon="upload" onClick={() => navigate('/import')}>Import from CSV</Button>
          {needsSetup && !isSample ? (
            <Button variant="quiet" size="l" icon="wrench" onClick={() => navigate('/welcome')}>Set up Asfound on this site</Button>
          ) : null}
        </div>
        {sampleError ? <Notice tone="caution" title="The sample lab did not load">{sampleError.message}</Notice> : (
          <p className="bt-label bt-board__note">
            The sample lab is a biotech QC lab with 14 instruments, half a year of bookings and a calibration certificate waiting to be recorded. It stays apart from your own instruments.
          </p>
        )}
      </div>
      <div className="bt-board__grid bt-board__ghosts">
        <button type="button" className="bt-ghost bt-ghost--action" onClick={() => navigate('/import')}>
          <Icon name="upload" size={20} />
          <span className="bt-strong">Add your instruments</span>
          <span className="bt-label">A CSV file with each instrument, the parameters you calibrate and their limits</span>
        </button>
        <div className="bt-ghost" aria-hidden="true"><i /><i /><b /><i /></div>
        <div className="bt-ghost" aria-hidden="true"><i /><i /><b /><i /></div>
      </div>
    </section>
  );
}

function BoardSkeleton() {
  return (
    <section className="bt-board" aria-busy="true" aria-label="Loading the instruments">
      <div className="bt-board__head"><div className="bt-board__titles"><Skeleton w={220} h={34} /><Skeleton w={260} h={18} /></div></div>
      <div className="bt-board__grid">
        {Array.from({ length: 6 }, (_, k) => (
          <div key={k} className="bt-itag bt-board__skel" aria-hidden="true">
            <div className="bt-itag__head"><div className="bt-board__skelid"><Skeleton w={96} h={22} /><Skeleton w={160} h={16} /></div><Skeleton w={110} h={20} /></div>
            <div className="bt-itag__trace"><div className="bt-itag__plot" /></div>
            <div className="bt-itag__facts"><Skeleton h={16} /><Skeleton w="70%" h={16} /></div>
          </div>
        ))}
      </div>
    </section>
  );
}
