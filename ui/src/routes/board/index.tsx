// Health board. Owner: 03.2 (scaffold version: real empty state and honest errors, replaced by the board).
import { useEffect, useState } from 'react';
import { Button } from '../../kit/components/controls';
import { Notice, Skeleton } from '../../kit/components/display';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';

export default function Board(_props: ScreenProps) {
  const { labId, setLabId, refresh } = useLab();
  const { navigate } = useRouter();
  const [state, setState] = useState<{ loading: boolean; count: number; error: AppErrorShape | null }>({ loading: true, count: 0, error: null });
  const [loadingSample, setLoadingSample] = useState(false);

  useEffect(() => {
    let live = true;
    call<{ instruments: unknown[] }>('board.list', { labId }).then((r) => {
      if (!live) return;
      setState(r.ok ? { loading: false, count: r.data.instruments.length, error: null } : { loading: false, count: 0, error: r.error });
    });
    return () => { live = false; };
  }, [labId]);

  const loadSample = async () => {
    setLoadingSample(true);
    const r = await call('lab.loadSample', { labId: 'sample' });
    setLoadingSample(false);
    if (r.ok) { setLabId('sample'); await refresh(); } else setState((s) => ({ ...s, error: r.error }));
  };

  if (state.loading) return <div className="bt-shell__loading" aria-busy="true"><Skeleton w="30%" h={28} /><Skeleton h={160} /></div>;
  return (
    <section className="bt-empty" aria-labelledby="board-title">
      <h1 id="board-title" className="bt-title">Instruments</h1>
      {state.error ? <Notice tone="caution" title="The board could not load">{state.error.message}</Notice> : null}
      {!state.error && state.count === 0 ? (
        <Notice title="No instruments yet">Load the sample lab to see a failed calibration traced to its runs, or import your own instruments from a CSV file.</Notice>
      ) : null}
      <div className="bt-start__actions">
        <Button variant="primary" icon="bench" pending={loadingSample} pendingLabel="Loading the sample lab" onClick={loadSample}>Load sample lab</Button>
        <Button variant="secondary" icon="upload" onClick={() => navigate('/import')}>Import from CSV</Button>
      </div>
    </section>
  );
}
