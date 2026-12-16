// The full-page shell inside Jira: the app bar (brand, sample marker, places, Ask Lab desk) and the routed screen.
// Screens are lazy so the board does not carry the calendar's code. Each screen lives in ui/src/routes/<key>/ (owners in
// the stage files) and gets the route params.
import { Component, lazy, Suspense, type ComponentType, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { Logo } from '../kit/components/Logo';
import { Button, Select } from '../kit/components/controls';
import { Notice, Skeleton } from '../kit/components/display';
import { Icon } from '../kit/components/Icon';
import { LabProvider, useLab } from './lab';
import { RouterProvider, useRouter, type ScreenKey } from './router';

export interface ScreenProps {
  params: Record<string, string>;
  query: URLSearchParams;
}

const screens: Record<ScreenKey, ComponentType<ScreenProps>> = {
  board: lazy(() => import('../routes/board')),
  calendar: lazy(() => import('../routes/calendar')),
  deviations: lazy(() => import('../routes/deviations')),
  settings: lazy(() => import('../routes/settings')),
  welcome: lazy(() => import('../routes/welcome')),
  import: lazy(() => import('../routes/import')),
  instrument: lazy(() => import('../routes/instrument')),
  impact: lazy(() => import('../routes/impact')),
  deviation: lazy(() => import('../routes/deviation')),
};

const PLACES: { value: string; label: string; screens: ScreenKey[] }[] = [
  { value: 'board', label: 'Instruments', screens: ['board', 'instrument', 'impact', 'welcome', 'import'] },
  { value: 'calendar', label: 'Bookings', screens: ['calendar'] },
  { value: 'deviations', label: 'Deviations', screens: ['deviations', 'deviation'] },
  { value: 'settings', label: 'Settings', screens: ['settings'] },
];

class ScreenBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[screen]', error, info.componentStack); }
  componentDidUpdate(prev: { resetKey: string }) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (this.state.error) {
      return (
        <Notice tone="signal" title="This screen stopped working" action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}>
          Nothing you saved is lost. Reload the page if it happens again.
        </Notice>
      );
    }
    return this.props.children;
  }
}

function AskLabDesk() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    import('@forge/bridge').then(({ rovo }) => rovo.isEnabled()).then((v) => setEnabled(v === true)).catch(() => setEnabled(false));
  }, []);
  if (!enabled) return null;
  const open = async () => {
    const { rovo } = await import('@forge/bridge');
    await rovo.open({ type: 'forge', agentName: 'Lab desk', agentKey: 'lab-desk' });
  };
  return <Button variant="quiet" icon="info" className="bt-appbar__ask" onClick={open}>Ask Lab desk</Button>;
}

function Shell() {
  const { screen, params, query, path, navigate } = useRouter();
  const { labId, info, setLabId } = useLab();

  useEffect(() => {
    window.scrollTo(0,0);
    if (!screen) navigate('/board', { replace: true });
  }, [screen, navigate]);

  const place = PLACES.find((p) => screen && p.screens.includes(screen))?.value ?? 'board';
  const Screen = screen ? screens[screen] : null;

  return (
    <div className="bt-screen bt-shell af-shell">
      <aside className="af-rail">
        <button type="button" className="af-wordmark" aria-label="Asfound home" onClick={()=>navigate('/board')}><Logo height={19}/></button>
        <div className="af-workspace">
          <Select hideLabel label="Workspace" value={labId} options={[
            {value:'main',label:'Site lab',detail:'Your instruments'},
            ...(info?.sampleLoaded || labId==='sample'?[{value:'sample',label:'Sample lab',detail:'Synthetic instruments'}]:[]),
            {value:'welcome',label:'Sample cases',detail:'Oven and reference weight'},
            {value:'import',label:'Import records',detail:'Instruments and runs'}
          ]} onChange={place=>{
            if(place==='main'||place==='sample'){setLabId(place);navigate('/board?lab='+place);}
            else navigate('/'+place);
          }}/>
        </div>
        <nav aria-label="Lab workspace">
          {PLACES.map((p,j)=><button type="button" key={p.value} aria-current={place===p.value?'page':undefined} onClick={()=>navigate('/'+p.value)}><Icon name={['method','calendar','issue','wrench'][j]} size={18}/><span>{p.label}</span></button>)}
        </nav>
        <div className="af-utility">
          {import.meta.env.DEV ? <small>Local preview</small> : <AskLabDesk/>}
        </div>
      </aside>
      <main className="bt-shell__main">
        <ScreenBoundary resetKey={path}>
          <Suspense fallback={<div className="bt-shell__loading" aria-busy="true"><Skeleton w="40%" h={28} /><Skeleton h={120} /></div>}>
            {Screen ? <Screen key={labId+path+query.toString()} params={params} query={query} /> : null}
          </Suspense>
        </ScreenBoundary>
      </main>
    </div>
  );
}

export function App() {
  return (
    <RouterProvider>
      <LabProvider>
        <Shell />
      </LabProvider>
    </RouterProvider>
  );
}
