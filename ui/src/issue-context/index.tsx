// The owner's runs inside their Jira issue (jira:issueContext, 02.3). Each affected run with its reason and the three
// decisions right here, so the owner never has to leave the issue; the same record as the deviation page.
import { useCallback, useEffect, useState } from 'react';
import type { DeviationRun } from '@domain/types';
import { Button } from '../kit/components/controls';
import { Notice, Skeleton, StateWord } from '../kit/components/display';
import { DecisionTicks } from '../kit/object/Deviation';
import {
  accountName, headline, instrumentName, issueContext, personName, projectName, runLines, shortWhen,
  type AppErrorShape, type IssueContextAnswer,
} from '../routes/deviation/model';
import { RunDecision, RunItem } from '../routes/deviation/parts';
import '../routes/deviation/deviation.css';
import './issue-context.css';

async function openInApp(deviationId: string, labId: string) {
  try {
    const { view, router } = await import('@forge/bridge');
    const ctx = (await view.getContext()) as { localId?: string; environmentId?: string };
    const m = /extension\/([0-9a-f-]+)\/([0-9a-f-]+)\//i.exec(ctx.localId ?? '');
    const appId = m?.[1];
    const envId = ctx.environmentId ?? m?.[2];
    if (appId && envId) await router.navigate(`/jira/apps/${appId}/${envId}/deviation/${encodeURIComponent(deviationId)}?lab=${labId}`);
  } catch {
    window.location.assign(`/deviation/${encodeURIComponent(deviationId)}?lab=${labId}`);
  }
}

export default function IssueContext() {
  const [data, setData] = useState<IssueContextAnswer | null>(null);
  const [error, setError] = useState<AppErrorShape | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const r = await issueContext();
    if (r.ok) setData(r.data); else setError(r.error);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) {
    return (
      <div className="bt-ip">
        <Notice tone="caution" title="Runs could not load" action={<Button onClick={() => void load()}>Try again</Button>}>{error.message}</Notice>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="bt-ip" aria-busy="true">
        <Skeleton w="50%" h={22} />
        <Skeleton h={80} />
        <Skeleton h={120} />
      </div>
    );
  }

  const d = { ...data.deviation, runs: data.deviation.runs?.length ? data.deviation.runs : data.runs };
  const tz = data.timeZone ?? 'UTC';
  const closed = d.status === 'closed';
  const mineIds = new Set(data.runs.map((r) => r.bookingId));
  const mine = runLines(d).filter((l) => mineIds.has(l.run.bookingId));
  const affected = mine.filter((l) => l.run.verdict === 'affected');
  const cleared = mine.filter((l) => l.run.verdict === 'cleared');
  const closer = accountName(d, d.closedBy);
  const owner = data.ownerId ? personName(d, data.ownerId) : null;
  const project = projectName(d, data.projectKey) ?? data.projectKey;

  const saveRun = (run: DeviationRun) => {
    setData((prev) => prev && {
      ...prev,
      runs: prev.runs.map((r) => (r.bookingId === run.bookingId ? { ...r, ...run } : r)),
      deviation: { ...prev.deviation, runs: (prev.deviation.runs ?? []).map((r) => (r.bookingId === run.bookingId ? { ...r, ...run } : r)) },
    });
  };
  const toRun = (id: string) => {
    const el = document.getElementById(`ip-run-${id}`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  };

  return (
    <div className="bt-ip">
      <header className="bt-ip__head">
        <h1 className="bt-ip__id"><span className="bt-tag">{d.number}</span><span className="bt-tag">{instrumentName(d)}</span></h1>
        <p className="bt-strong">{headline(d, tz)}</p>
        {owner ? <p className="bt-label">{owner}{project ? `, ${project}` : ''}</p> : null}
        {affected.length ? (
          <p className="bt-ip__progress bt-label" role="status">
            <DecisionTicks runs={affected.map(l => l.run)} />
            {affected.filter((l) => l.run.disposition).length} of {affected.length} decided

          </p>
        ) : null}
      </header>

      {closed ? (
        <Notice title="This deviation is closed">
          Closed {d.closedAt ? shortWhen(d.closedAt, tz) : ''}{closer ? ` by ${closer}` : ''}. Decisions are read only.
        </Notice>
      ) : null}

      {affected.length ? (
        <>
          {!closed && affected.some(l => !l.run.disposition) &&
            <Button block variant="secondary" onClick={() => toRun(affected.find(l => !l.run.disposition)!.run.bookingId)}>Next undecided run</Button>}
          <ul className="bt-dv-rows">
            {affected.map((l) => (
              <RunItem key={l.run.bookingId} id={`ip-run-${l.run.bookingId}`} d={d} line={l} tz={tz} showOwner={!owner}>
                <RunDecision d={d} labId={data.labId} tz={tz} run={l.run} readOnly={closed} onSaved={saveRun} />
              </RunItem>
            ))}
          </ul>
        </>
      ) : (
        <p className="bt-body">No run in this issue needs a decision.</p>
      )}

      {cleared.length ? (
        <details className="bt-ip__cleared"><summary style={{cursor:"pointer"}}>
          <StateWord kind="cleared">{cleared.length === 1 ? '1 of your runs is cleared' : `${cleared.length} of your runs are cleared`}</StateWord></summary>
          <ul className="bt-dv-rows">
            {cleared.map((l) => <RunItem key={l.run.bookingId} d={d} line={l} tz={tz} />)}
          </ul>
        </details>
      ) : null}

      <div className="bt-ip__foot">
        <p className="bt-label">Times in {tz.replaceAll('_',' ')}</p>
        <Button variant="quiet" icon="external" onClick={() => void openInApp(d.id, data.labId)}>Open {d.number} in Asfound</Button>
      </div>
    </div>
  );
}
