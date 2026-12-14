// Settings. Owner: 03.4 (scaffold version: shows what the site offers once settings.options exists).
import { useEffect, useState } from 'react';
import { Notice, Skeleton } from '../../kit/components/display';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import type { ScreenProps } from '../../app/App';

export default function Settings(_props: ScreenProps) {
  const { labId } = useLab();
  const [state, setState] = useState<{ loading: boolean; error: AppErrorShape | null }>({ loading: true, error: null });

  useEffect(() => {
    let live = true;
    call('settings.options', { labId }).then((r) => { if (live) setState({ loading: false, error: r.ok ? null : r.error }); });
    return () => { live = false; };
  }, [labId]);

  if (state.loading) return <div className="bt-shell__loading" aria-busy="true"><Skeleton w="30%" h={28} /><Skeleton h={120} /></div>;
  return (
    <section className="bt-empty" aria-labelledby="set-title">
      <h1 id="set-title" className="bt-title">Settings</h1>
      {state.error ? <Notice tone="caution" title="Settings could not load">{state.error.message}</Notice>
        : <Notice title="Where Benchtrace writes">The Jira project for deviation issues, the service desk for repair requests and the Confluence space for reports are chosen here.</Notice>}
    </section>
  );
}
