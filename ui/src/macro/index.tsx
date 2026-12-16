// Live deviation status inside the Confluence report (the "Asfound deviation status" macro).
// The report page carries the deviation id as a macro parameter (and as the page property `benchtrace`); this reads the
// deviation from the same shared database as the Jira pages, so the block is always current. Without data it says why.
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import type { LabId } from '@domain/types';
import { call } from '../app/api';
import { Notice, Skeleton, StateWord } from '../kit/components/display';

interface RunLite { bookingId: string; verdict: 'affected' | 'cleared'; disposition: 'retest' | 'accept' | 'discard' | null }
interface ArtifactLite { kind: string; status: string; externalKey: string | null; url: string | null; errorMessage?: string | null }
interface DeviationLite {
  id: string;
  number: string;
  instrumentId: string;
  status: 'opening' | 'open' | 'closed';
  closedAt?: string | null;
  runs: RunLite[];
  artifacts: ArtifactLite[];
}

type Load =
  | { state: 'loading' }
  | { state: 'ready'; dev: DeviationLite; at: number }
  | { state: 'note'; title: string; text: string };

interface Target { deviationId: string | null; labId: LabId | null }

/** The deviation id from the macro's own parameters, else from the page property written with the report. */
async function findTarget(): Promise<Target> {
  try {
    const bridge = await import('@forge/bridge');
    const ctx = (await bridge.view.getContext()) as { extension?: Record<string, any> };
    const ext = ctx.extension ?? {};
    const cfg = (ext.config ?? ext.macro?.config ?? {}) as Record<string, unknown>;
    const fromConfig = typeof cfg.deviationId === 'string' ? cfg.deviationId : null;
    const lab = cfg.labId === 'sample' || cfg.labId === 'main' ? (cfg.labId as LabId) : null;
    if (fromConfig) return { deviationId: fromConfig, labId: lab };
    const pageId = ext.content?.id ?? ext.contentId;
    if (pageId) {
      const res = await bridge.requestConfluence(`/wiki/api/v2/pages/${encodeURIComponent(String(pageId))}/properties?key=benchtrace`);
      if (res.ok) {
        const json = (await res.json()) as { results?: { value?: { deviationId?: string; labId?: string } }[] };
        const v = json.results?.[0]?.value;
        if (v?.deviationId) return { deviationId: v.deviationId, labId: v.labId === 'sample' ? 'sample' : v.labId === 'main' ? 'main' : null };
      }
    }
  } catch {
    /* outside Confluence (standalone page): fall through */
  }
  return { deviationId: null, labId: null };
}

async function fetchDeviation(t: Target): Promise<Load> {
  const labs: LabId[] = t.labId ? [t.labId] : ['main', 'sample'];
  let last: Load = { state: 'note', title: 'Asfound has no data for this block yet', text: 'Open the deviation in Asfound in Jira and come back to this page.' };
  for (const labId of labs) {
    const r = await call<{ deviation?: DeviationLite } & Partial<DeviationLite>>('deviation.get', { id: t.deviationId, labId });
    if (r.ok) {
      const dev = (r.data.deviation ?? r.data) as DeviationLite;
      if (dev && Array.isArray(dev.runs)) return { state: 'ready', dev, at: Date.now() };
      continue;
    }
    if (r.error.code === 'not_found') continue;
    if (r.error.code === 'not_built') {
      return { state: 'note', title: 'Asfound is not ready on this site yet', text: 'The deviation service has not been set up here. Open Asfound in Jira once, then reload this page.' };
    }
    last = { state: 'note', title: 'Asfound could not read this deviation', text: r.error.message };
    break;
  }
  return last;
}

const WORD: Record<string, string> = { retest: 'retest', accept: 'accepted', discard: 'discarded' };

const box: CSSProperties = { background: 'var(--bt-paper)', borderRadius: 8, boxShadow: 'var(--bt-shadow-rest)', padding: 16, display: 'grid', gap: 12 };

async function open(url: string) {
  try {
    const { router } = await import('@forge/bridge');
    await router.open(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

export default function Macro() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  const refresh = useCallback(async () => {
    const t = await findTarget();
    if (!t.deviationId) {
      setLoad({ state: 'note', title: 'This block is not linked to a deviation', text: 'It shows the live status once it sits on the report page that Asfound creates for a deviation.' });
      return;
    }
    setLoad(await fetchDeviation(t));
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => window.clearInterval(id);
  }, [refresh]);

  if (load.state === 'loading') {
    return <div style={box} aria-busy="true"><Skeleton w="40%" h={22} /><Skeleton h={14} /><Skeleton w="70%" h={14} /></div>;
  }
  if (load.state === 'note') return <Notice tone="caution" title={load.title}>{load.text}</Notice>;

  const { dev } = load;
  const affected = dev.runs.filter((r) => r.verdict === 'affected');
  const cleared = dev.runs.length - affected.length;
  const decided = affected.filter((r) => r.disposition);
  const counts = (['retest', 'accept', 'discard'] as const).map((k) => [k, affected.filter((r) => r.disposition === k).length] as const).filter(([, n]) => n > 0);
  const links = dev.artifacts.filter((a) => a.status === 'created' && a.externalKey && a.kind !== 'confluence_report');
  const failed = dev.artifacts.filter((a) => a.status === 'failed').length;
  const closed = dev.status === 'closed';

  return (
    <div style={box}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <p className="bt-tag">{dev.number}, {dev.instrumentId}</p>
        <StateWord kind={closed ? 'in-tolerance' : 'out-of-tolerance'}>{dev.status === 'opening' ? 'Opening' : closed ? 'Closed' : 'Open'}</StateWord>
      </div>
      <p className="bt-body">
        <span className="bt-strong">{affected.length} affected</span>, {cleared} cleared
        {affected.length ? '. ' : '.'}
        {affected.length ? (
          <>
            <span className="bt-strong">{decided.length} of {affected.length}</span> affected runs have a disposition
            {counts.length ? ` (${counts.map(([k, n]) => `${n} ${WORD[k]}`).join(', ')})` : ''}.
          </>
        ) : null}
      </p>
      {affected.length ? (
        <div style={{ display: 'flex', gap: 3 }} role="img" aria-label={`${decided.length} of ${affected.length} affected runs decided`}>
          {affected.map((r) => (
            <span
              key={r.bookingId}
              title={`${r.bookingId}: ${r.disposition ? WORD[r.disposition] : 'not decided'}`}
              style={{ flex: 1, maxWidth: 28, height: 10, borderRadius: 2, background: r.disposition ? 'var(--bt-text)' : 'transparent', boxShadow: r.disposition ? 'none' : 'inset 0 0 0 1.5px var(--bt-edge)' }}
            />
          ))}
        </div>
      ) : null}
      {links.length ? (
        <p className="bt-label">
          Created:{' '}
          {links.map((a, i) => (
            <span key={`${a.kind}${a.externalKey}`}>
              {i ? ', ' : ''}
              {a.url ? <a href={a.url} onClick={(ev) => { ev.preventDefault(); void open(a.url as string); }}>{a.externalKey}</a> : a.externalKey}
            </span>
          ))}
        </p>
      ) : null}
      {failed ? <p className="bt-label" style={{ color: 'var(--bt-signal-text)' }}>{failed === 1 ? 'One item' : `${failed} items`} could not be created yet. Retry in Asfound.</p> : null}
      <p className="bt-label">Read from Asfound at {new Date(load.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Updates every 30 seconds.</p>
    </div>
  );
}
