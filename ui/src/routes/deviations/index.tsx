// Deviations list. Owner: 02.3 (scaffold version: real empty state).
import { useEffect, useState } from 'react';
import { Notice, Skeleton } from '../../kit/components/display';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import type { ScreenProps } from '../../app/App';

export default function Deviations(_props: ScreenProps) {
  const { labId } = useLab();
  const [state, setState] = useState<{ loading: boolean; count: number; error: AppErrorShape | null }>({ loading: true, count: 0, error: null });

  useEffect(() => {
    let live = true;
    call<unknown[]>('deviation.list', { labId }).then((r) => {
      if (live) setState(r.ok ? { loading: false, count: r.data.length, error: null } : { loading: false, count: 0, error: r.error });
    });
    return () => { live = false; };
  }, [labId]);

  if (state.loading) return <div className="bt-shell__loading" aria-busy="true"><Skeleton w="30%" h={28} /><Skeleton h={120} /></div>;
  return (
    <section className="bt-empty" aria-labelledby="dev-title">
      <h1 id="dev-title" className="bt-title">Deviations</h1>
      {state.error ? <Notice tone="caution" title="Deviations could not load">{state.error.message}</Notice>
        : state.count === 0 ? <Notice title="No deviations">When a calibration or check fails and you open a deviation, it is tracked here until every affected run has a disposition.</Notice> : null}
    </section>
  );
}
