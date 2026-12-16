// Health board (03.2): what the lab opens every day. In five seconds it says which instruments cannot be used today and
// why, and which can; each instrument is the kit's asset tag with its live evidence trace; one click opens its page.
// Filters by kind and location (and a find field) hold a 70-instrument lab. An empty lab leads to the sample lab,
// import or site setup.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../../kit/components/controls';
import { Notice, Skeleton } from '../../kit/components/display';
import { Icon } from '../../kit/components/Icon';
import { call, type AppErrorShape, type Result } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';
import { BoardTag, Certificate } from './BoardTag';
import { applyFilters, filterOptions, isBlocked, labLocal, NO_FILTERS, sortForToday, type BoardResult, type Filters } from './model';
import Welcome from '../welcome';
import './board.css';

const standalone = () => import.meta.env.VITE_FIXTURE_PREVIEW === "1" && import.meta.env.DEV && window.top === window;

async function fetchBoard(labId: string): Promise<Result<BoardResult>> {
  if (standalone()) return (await import('./dev-sample')).devBoard(labId);
  return call<BoardResult>('board.list', { labId });
}
const FILTER_KEY = (lab: string) => `asfound.board.filters.${lab}`;
function readFilters(lab: string): Filters {
  try { return { ...NO_FILTERS, ...JSON.parse(sessionStorage.getItem(FILTER_KEY(lab)) ?? '{}') }; } catch { return NO_FILTERS; }
}

const longDay = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

type State = { phase: 'loading' } | { phase: 'error'; error: AppErrorShape } | { phase: 'ready'; board: BoardResult };

export default function Board(_props: ScreenProps) {
  const { labId, info } = useLab();
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [filters, setFiltersState] = useState<Filters>(() => readFilters(labId));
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
  if (!board.instruments.length) return <Welcome />;
  return <Filled board={board} filters={filters} setFilters={setFilters} labName={(info?.lab as { name?: string } | undefined)?.name} />;
}

function Filled({ board, filters, setFilters, labName }: { board: BoardResult; filters: Filters; setFilters: (f: Filters) => void; labName?: string }) {
  const { navigate } = useRouter();
  const now = useMemo(() => labLocal(new Date().toISOString(), board.timeZone), [board.timeZone]);
  const all = useMemo(() => sortForToday(board.instruments), [board.instruments]);
  const [scope,setScope]=useState('all');
  const matches=useMemo(()=>applyFilters(all,filters),[all,filters]);
  const options=useMemo(()=>filterOptions(all,filters),[all,filters]);
  const groups=[
    {id:'all',label:'All',items:matches},
    {id:'blocked',label:'Blocked',items:matches.filter(isBlocked)},
    {id:'review',label:'To review',items:matches.filter(i=>i.pendingVisit||i.openDeviation)},
    {id:'available',label:'Bookable',items:matches.filter(i=>!isBlocked(i))},
  ];
  const shown=groups.find(v=>v.id===scope)!.items;
  const filtered=!!(filters.text || filters.kind!=='all' || filters.location!=='all' || scope!=='all');
  const clear=()=>{setFilters(NO_FILTERS);setScope('all');};
  const featured=board.isSample ? ['HPLC-3','W-010'].flatMap(id=>all.filter(i=>i.id===id)) : [];
  return <section className="bt-board" aria-labelledby="board-title">
    <header className="bt-board__head">
      <div><h1 className="bt-title" id="board-title">Instruments</h1>
        <p className="bt-quiet">{labName && labName+', '}{longDay(board.today)}</p></div>
      <div className="af-register-tools">
        <Button icon="upload" onClick={()=>navigate('/import')}>Import records</Button>
        <Button icon="calendar" onClick={()=>navigate('/calendar')}>Bookings</Button>
      </div>
    </header>
    {!!featured.length && <section className="af-cert-slips" aria-label="Sample calibration reviews">
      {featured.map((i,n)=><Certificate key={i.id} inst={i} primary={n===0}/>)}
    </section>}
    <section className="af-register" aria-label="Instrument register">
      <div className="af-register-head">
        <div className="af-register-tabs" role="group" aria-label="Filter by availability">
          {groups.map(g=><button type="button" key={g.id} aria-pressed={g.id===scope} onClick={()=>setScope(g.id)}>{g.label} <span>{g.items.length}</span></button>)}
        </div>
        <div className="bt-board__filters" role="search" aria-label="Filter instruments">
          <label><Icon name="search" size={18}/><input type="search" aria-label="Find instrument" placeholder="ID, model or serial" value={filters.text}
            onChange={e=>setFilters({...filters,text:e.target.value})}/></label>
          {(['kind','location'] as const).map(k=><label key={k}><select aria-label={k==='kind'?'Kind':'Location'} value={filters[k]} onChange={e=>setFilters({...filters,[k]:e.target.value})}>
            {(k==='kind'?options.kinds:options.locations).map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
          </select><Icon name="chevron" size={16}/></label>)}
        </div>
      </div>
      {filtered && <div className="af-register-summary"><span aria-live="polite">Showing {shown.length} of {all.length} instruments</span><Button variant="quiet" onClick={clear}>Clear filters</Button></div>}
      {!!shown.length && <div className="af-register-labels bt-label" aria-hidden>
        <span>Instrument</span><span>Location / serial</span><span>As found, 6 weeks</span><span>Last good check</span><span>Status</span><span></span>
      </div>}
      {shown.map(i=><BoardTag key={i.id} inst={i} timeZone={board.timeZone} now={now}/>)}
      {!shown.length && <p className="af-register-none">No instrument matches these filters.</p>}
    </section>
  </section>;
}

function BoardSkeleton() {
  return <section className="bt-board" aria-busy="true" aria-label="Loading the instruments">
    <Skeleton w={220} h={34}/><Skeleton h={150}/>{Array.from({length:6},(_,k)=><Skeleton h={52} key={k}/>)}
  </section>;
}
