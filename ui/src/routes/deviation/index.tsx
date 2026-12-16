// The deviation page (02.3). After "Open deviation" this page drives `deviation.advance` one artifact per call and shows
// each one turning from pending into a real link; a failure stays at its row with the reason and Retry. Below: the
// affected runs by owner with their dispositions, the cleared runs with their reasons, and closure.
// A refresh in the middle resumes: the page loads the deviation and continues with whatever is still pending.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact, DeviationRun } from '@domain/types';
import { Button } from '../../kit/components/controls';
import { Notice, Skeleton, StateSign, StateWord } from '../../kit/components/display';
import { Dialog } from '../../kit/components/overlay';
import { DecisionTicks, ErrorScale } from '../../kit/object/Deviation';
import { useLab } from '../../app/lab';
import { Link, useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';
import {
  accountName, advanceDeviation, affectedOf, closeDeviation, decidedOf, matchesRun, reasonText, paramFor, nb, getDeviation, groupByOwner, instrumentName,
  isFinished, labTimeZone, mergeAdvance, needsAdvance, personName, projectName, retryArtifact, runLines, shortWhen, unwrapDeviation,
  type AppErrorShape, type DeviationFull,
} from './model';
import { ArtifactRow, ExternalKey, onExternalClick, RunDecision, RunItem } from './parts';
import { plainU, plusMinusU, signedU } from '../../../../src/report/format';
import { Icon } from '../../kit/components/Icon';
import { Retest } from './Retest';
import './deviation.css';

const sig = (d: DeviationFull | null) => (d?.artifacts ?? []).map((a) => `${a.id}:${a.status}:${a.externalKey ?? ''}`).join('|') + `|${d?.status}`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));


export default function DeviationScreen({ params }: ScreenProps) {
  const { labId, info } = useLab();
  const { navigate } = useRouter();
  const tz = labTimeZone(info);
  const id = params.id;

  const [d, setD] = useState<DeviationFull | null>(null);
  const [loadError, setLoadError] = useState<AppErrorShape | null>(null);
  const [advanceError, setAdvanceError] = useState<AppErrorShape | null>(null);
  const [driving, setDriving] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [closing, setClosing] = useState<'confirm' | 'working' | null>(null);
  const [closeError, setCloseError] = useState<AppErrorShape | null>(null);
  const [selection, select] = useState<string | null>(null);
  const [query, search] = useState('');
  const ledger = useRef<HTMLElement>(null);
  const dRef = useRef<DeviationFull | null>(null);
  const running = useRef(false);
  const alive = useRef(true);

  const put = useCallback((next: DeviationFull) => { dRef.current = next; setD(next); }, []);

  const drive = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setDriving(true);
    setAdvanceError(null);
    let idle = 0;
    try {
      while (alive.current) {
        const r = await advanceDeviation(labId, id);
        if (!alive.current) break;
        if (!r.ok) { setAdvanceError(r.error); break; }
        const next = mergeAdvance(dRef.current, r.data);
        const moved = sig(next) !== sig(dRef.current);
        put(next);
        if (r.data.done || !needsAdvance(next)) break;
        if (moved) { idle = 0; continue; }
        // Nothing changed: another window holds the item, or Jira asked to wait. Wait for the real lease, not a show.
        idle += 1;
        if (idle > 20) {
          setAdvanceError({ code: 'internal', retryable: true, message: 'The remaining items are still being created elsewhere. Continue in a moment to see them.' });
          break;
        }
        await pause(1500);
      }
    } finally {
      running.current = false;
      if (alive.current) setDriving(false);
    }
  }, [labId, id, put]);

  const load = useCallback(async () => {
    setLoadError(null);
    const r = await getDeviation(labId, id);
    if (!alive.current) return;
    if (!r.ok) { setLoadError(r.error); return; }
    const next = unwrapDeviation(r.data);
    put(next);
    if (needsAdvance(next)) void drive();
  }, [labId, id, put, drive]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const retry = async (a: Artifact) => {
    setRetrying(a.id);
    const r = await retryArtifact(labId, a.id);
    setRetrying(null);
    const cur = dRef.current;
    if (!cur) return;
    if (!r.ok) { setAdvanceError(r.error); return; }
    put({ ...cur, artifacts: cur.artifacts.map((x) => (x.id === a.id ? { ...x, ...r.data.artifact } : x)) });
    void drive();
  };

  const saveRun = (run: DeviationRun) => {
    const cur = dRef.current;
    if (!cur) return;
    put({ ...cur, runs: cur.runs.map((r) => (r.bookingId === run.bookingId ? { ...r, ...run } : r)) });
  };

  const close = async () => {
    setClosing('working');
    setCloseError(null);
    const fresh = await getDeviation(labId, id); // dispositions may have moved the version since this page loaded
    if (!fresh.ok) { setCloseError(fresh.error); setClosing('confirm'); return; }
    const base = unwrapDeviation(fresh.data);
    const seen = dRef.current;
    if (!seen || seen.status !== base.status || base.runs.some(run =>
      seen.runs.find(s => s.bookingId === run.bookingId)?.rowVersion !== run.rowVersion)) {
      put(base);
      setClosing(null);
      setCloseError({ code: 'stale', message: 'The record changed. Review the latest decisions before closing.', retryable: true });
      return;
    }
    const r = await closeDeviation(labId, id, base.rowVersion);
    if (!r.ok) {
      setCloseError(r.error);
      setClosing('confirm');
      if (fresh.ok) put(mergeAdvance(dRef.current, { deviation: base, artifacts: base.artifacts, done: true }));
      return;
    }
    const closedDev = unwrapDeviation(r.data);
    put(mergeAdvance(dRef.current, { deviation: closedDev, artifacts: closedDev.artifacts, done: true }));
    setClosing(null);
  };

  const lines = useMemo(() => (d ? runLines(d) : []), [d]);

  if (loadError) {
    return (
      <section className="bt-dv bt-dv--message">
        <Notice
          tone={loadError.code === 'not_found' ? 'ink' : 'caution'}
          title={loadError.code === 'not_found' ? 'This deviation is not in this lab' : 'The deviation could not load'}
          action={loadError.code === 'not_found'
            ? <Button onClick={() => navigate('/deviations')}>All deviations</Button>
            : <Button onClick={() => void load()}>Try again</Button>}
        >
          {loadError.message}
        </Notice>
      </section>
    );
  }
  if (!d) return <DeviationSkeleton />;

  const inst = instrumentName(d);
  const closed = d.status === 'closed';
  const artifacts = d.artifacts ?? [];
  const failed = artifacts.filter(a => a.status === 'failed');
  const unfinished = artifacts.filter(a => !isFinished(a));
  const current = driving ? unfinished[0]?.id : null;
  const affected = affectedOf(d);
  const decided = decidedOf(d);
  const left = affected.length - decided.length;
  const canClose = !closed && d.status === 'open' && !left && !unfinished.length && !driving && !retrying;
  const report = artifacts.find(a => a.kind === 'confluence_report' && a.status === 'created' && a.url);
  const groups = groupByOwner(lines.filter(l => l.run.verdict === 'affected'));
  const ownerKey = (g: typeof groups[number]) => JSON.stringify([g.ownerId,g.projectKey]);
  const issueFor = (g: typeof groups[number]) => artifacts.find(a => a.kind === 'owner_issue' && a.ownerId === g.ownerId && a.projectKey === g.projectKey);
  const receipts = artifacts.filter(a => a.kind !== 'owner_issue' || a.status === 'failed' || !groups.some(g => issueFor(g) === a));
  const cleared = lines.filter(l => l.run.verdict === 'cleared');
  const opener = accountName(d, d.openedBy);
  const closer = accountName(d, d.closedBy);
  const group = groups.find(g => ownerKey(g) === selection) ?? (selection === null ? groups[0] : undefined);
  const searching = !!query.trim();
  const showingCleared = !searching && !group;
  const selected = searching ? lines.filter(l => matchesRun(d, l, query)) : group?.lines ?? cleared;
  const shown = new Set(selected);
  const first = selected[0];
  const commonReason = !searching && group && selected.length > 1 && first &&
    selected.every(l => l.detail?.methodId === first.detail?.methodId &&
      l.detail?.instrumentId === first.detail?.instrumentId &&
      JSON.stringify(l.run.reasons) === JSON.stringify(first.run.reasons))
      ? reasonText(d,first.run.reasons,first.detail?.instrumentId) : '';
  const focusGroup = (key: string) => {
    search('');
    select(key);
    if (window.matchMedia('(max-width: 850px)').matches) {
      ledger.current?.scrollIntoView({block:'start', behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
      ledger.current?.focus({preventScroll:true});
    }
  };
  const status = d.view?.instrument?.status;
  const nextRun=groups.flatMap(g=>g.lines).find(l=>!l.run.disposition);
  const jumpToRun=(id:string)=>{
    const owner=groups.find(g=>g.lines.some(l=>l.run.bookingId===id));
    if(!owner)return;
    search('');select(ownerKey(owner));
    requestAnimationFrame(()=>{
      const el=document.getElementById('run-'+id);
      el?.scrollIntoView({block:'nearest'});
      (el?.querySelector<HTMLElement>('.af-decide') || el)?.focus({preventScroll:true});
    });
  };
  return (
    <div className="bt-dv">
      <header className="bt-dv-head">
        <div>
          <h1 className="bt-title"><Link className="af-case-back" to={`/deviations?lab=${labId}`}>Deviations</Link> <span>{d.number}</span></h1>
        </div>
        <div className="bt-dv-action" aria-live="polite">
          {closed ? <StateWord kind="cleared">Closed for editing</StateWord> : <>
            <span className={left ? 'bt-strong bt-signal-text' : 'bt-strong'}>
              {left ? `${left} of ${affected.length} ${affected.length === 1 ? 'run needs' : 'runs need'} a decision`
                : canClose ? 'Ready to close' : 'Creating linked work'}
            </span>
            {!!left && nextRun && <Button icon="chevron" onClick={()=>jumpToRun(nextRun.run.bookingId)}>Next undecided</Button>}
            {!left && <Button variant={canClose ? 'primary' : 'secondary'} disabled={!canClose} icon="check"
              onClick={() => { setCloseError(null); setClosing('confirm'); }}>Close deviation</Button>}
          </>}
        </div>
      </header>
      {closeError && !closing && <Notice tone="caution" title="Review updated decisions">{closeError.message}</Notice>}
      {d.warnings?.length ? <Notice tone="caution" title="Follow up manually">{d.warnings.map(w => <p key={w}>{w}</p>)}</Notice> : null}

      <div className="bt-dv-evidence bt-on-field">
        <div className="bt-dv-instrument">
          <Link to={`/instrument/${encodeURIComponent(inst)}?lab=${labId}`} className="bt-link bt-figure">{inst}</Link>
          {status === 'locked' ? <StateWord kind="locked">Locked</StateWord>
            : status === 'in_service' ? <StateWord kind="in-tolerance">In service</StateWord>
            : status && <span className="bt-label">{status.replaceAll('_',' ')}</span>}
        </div>
        <div className="af-run-strip" role="group" aria-label="Go to affected run">
          {groups.flatMap(g=>g.lines).map(({run})=><button type="button" key={run.bookingId}
            title={personName(d,run.ownerId)+' · '+(run.disposition||'Undecided')}
            data-done={!!run.disposition} aria-pressed={selected.some(l=>l.run.bookingId===run.bookingId)}
            onClick={()=>jumpToRun(run.bookingId)}>
            <span>{run.bookingId}</span>
            <i aria-hidden="true">{run.disposition && <Icon name="check" size={14}/>}</i>
          </button>)}
        </div>
        <details className="af-context">
          <summary>Calibration details</summary>
          <p className="bt-label">
            Opened {shortWhen(d.openedAt, tz)}{opener ? ` by ${opener}` : ''}
            {closed && d.closedAt ? `. Closed ${shortWhen(d.closedAt, tz)}${closer ? ` by ${closer}` : ''}` : ''}
          </p>
          <div className="bt-dv-points">
          {d.view?.failures?.flatMap(f => f.failingPoints.map((point,i) => (
            <div className="bt-dv-point" key={f.parameterKey+i}>
              <div>
                <p className="bt-strong">{f.label}{point.point !== null && ` at ${nb(plainU(point.point,paramFor(d,f.parameterKey).pointUnit))}`}</p>
                <p className="bt-label">
                  {point.start ? `From ${point.startCheckCode || (point.startEvidenceKind === 'calibration' ? 'calibration' : 'last check')} on ${shortWhen(point.start,tz)}` : 'From the first run on record'}
                  <br />to {shortWhen(point.end,tz)}
                </p>
              </div>
              {point.error !== null && <ErrorScale error={point.error} limit={f.acceptanceLimit} />}
              <div>
                <p className={point.error === null ? 'bt-strong' : 'bt-dv-value'}>{point.error === null ? 'No error value' : nb(signedU(point.error, f.unit))}</p>
                <p className="bt-label">Limit {nb(plusMinusU(f.acceptanceLimit,f.unit))}</p>
              </div>
            </div>
          )))}
        </div></details>
        <Button variant="secondary" icon="method" onClick={() => navigate(`/impact/${encodeURIComponent(d.triggerEventId)}?lab=${labId}`)}>View evidence</Button>
      </div>

      <div className="bt-dv-grid">
        <aside className="bt-dv-queue" id="decision-owners">
          <div className="bt-dv-queue-head">
            <h2 className="bt-heading">Owners</h2>
            <span className="bt-label">{artifacts.some(a => a.kind === 'owner_issue') ? 'Jira issue' : ''}</span>
          </div>
          {groups.map(g => {
            const issue = issueFor(g);
            const count = g.lines.filter(l => l.run.disposition).length;
            const name = personName(d,g.ownerId);
            return (
              <div key={ownerKey(g)} className="bt-dv-owner" data-current={!searching && group === g}>
                <button className="bt-dv-owner-button" type="button" onClick={() => focusGroup(ownerKey(g))}
                  aria-pressed={!searching && group === g}>
                  <strong>{name}</strong>
                  <span title={projectName(d,g.projectKey) ?? g.projectKey} className="bt-label">{g.projectKey}</span>
                  <span className="bt-dv-progress">
                    <DecisionTicks runs={g.lines.map(l => l.run)} />
                    <span className="bt-label">{count} / {g.lines.length}</span>
                  </span>
                </button>
                {issue?.status === 'created' && issue.url ? <ExternalKey url={issue.url} label={`Open Jira issue ${issue.externalKey} for ${name}`}>{issue.externalKey ?? 'Jira issue'}</ExternalKey>
                  : issue && <span className={`bt-label ${issue.status === 'failed' ? 'bt-signal-text' : ''}`}>
                    {issue.status === 'created' ? issue.externalKey ?? 'Created' : issue.status === 'failed' ? 'Issue failed'
                      : issue.id === current ? 'Creating issue' : 'Queued'}
                  </span>}
              </div>
            );
          })}
          {cleared.length > 0 && <button type="button" className="bt-dv-cleared" aria-pressed={showingCleared}
              onClick={() => focusGroup('cleared')}>
            <StateSign kind="cleared" size={20} />
            {cleared.length} {cleared.length === 1 ? 'run' : 'runs'} cleared
            <Icon name="chevron" size={16} />
          </button>}
        </aside>

        <section ref={ledger} tabIndex={-1} className="bt-dv-ledger" aria-labelledby="ledger-title">
          <div className="bt-dv-ledger-head">
            <div aria-live="polite">
              <h2 className="bt-heading" id="ledger-title">
                {searching ? `${shown.size} matching ${shown.size === 1 ? 'run' : 'runs'}` : group ? personName(d,group.ownerId) : 'Cleared runs'}
              </h2>
              <p className="bt-label">{searching ? 'Across all owners and verdicts'
                : group ? `${selected.length} affected ${selected.length === 1 ? 'run' : 'runs'} in ${group.projectKey}`
                : 'No decision needed'}</p>
            </div>
            <input className="af-review-search" value={query} type="search" aria-label="Find a run, method, sample or owner across all runs"
              placeholder="Find a run or sample" onChange={e => search(e.target.value)}/>
          </div>
          {selected.length === 0 && <div className="bt-dv-no-match">
            {searching ? <><p>No run matches your search.</p><Button onClick={() => search('')}>Clear search</Button></> : 'No runs in this window.'}
          </div>}
          {commonReason && <div className="bt-dv-reason">
            <span>{first.detail?.methodId}</span> {commonReason}
          </div>}
          <ul className="bt-dv-rows">
            {lines.map(l => (
              <RunItem key={l.run.bookingId} id={`run-${l.run.bookingId}`} d={d} line={l} tz={tz} showOwner={searching} compact={!!commonReason} hidden={!shown.has(l)}>
                {searching && <StateWord kind="affected">Affected</StateWord>}
                <RunDecision d={d} labId={labId} tz={tz} run={l.run} readOnly={closed} onSaved={saveRun}
                  retest={l.run.disposition==='retest'?<Retest line={l} deviation={d} tz={tz}/>:null}/>
              </RunItem>
            ))}
          </ul>
          <div className="bt-dv-ledger-foot">
            <button type="button" onClick={() => document.getElementById('decision-owners')?.scrollIntoView({block:'start'})}>Back to owners</button>
            <span className="bt-label">Times in {tz.replaceAll('_',' ')}</span>
          </div>
        </section>

        {(receipts.length > 0 || advanceError || unfinished.length > 0) && (
          <section className="bt-dv-links" aria-live="polite">
            <h2 className="bt-heading">Linked work</h2>
            {advanceError ? <Notice tone="caution" title="Creation paused" action={<Button onClick={() => void drive()}>Continue</Button>}>
              {advanceError.message} Existing links are saved.
            </Notice> : !driving && unfinished.length > 0 && !closed ? <Button onClick={() => void drive()}>Continue creating</Button> : null}
            <ul className="bt-created__list" onClick={onExternalClick}>
              {receipts.map(a => <ArtifactRow key={a.id} d={d} a={a} current={a.id === current} onRetry={() => void retry(a)}
                detail={a.kind === 'jsm_request' ? 'Jira Service Management' : a.kind === 'confluence_report' ? 'Confluence' : undefined} retrying={retrying === a.id} />)}
            </ul>
          </section>
        )}
      </div>

      {closing && (
        <Dialog title={`Close ${d.number}?`} onClose={() => { if (closing !== 'working') { setClosing(null); setCloseError(null); } }}
          footer={<>
            <Button variant="quiet" onClick={() => { setClosing(null); setCloseError(null); }} disabled={closing === 'working'}>Cancel</Button>
            <Button variant="primary" icon="check" pending={closing === 'working'} pendingLabel="Closing" onClick={() => void close()}>Close deviation</Button>
          </>}>
          <p className="bt-body">Closing makes the decisions read only.
            {report && ' Asfound will add the decisions to the Confluence assessment.'}
            {artifacts.some(a => a.kind === 'owner_issue' && a.status === 'created') && ' Jira issues move to Done where their workflows allow it.'}
          </p>
          {failed.length > 0 && <p className="bt-body bt-signal-text">Some links failed. Retry them before closing if you need them in the record.</p>}
          <p className="bt-body bt-quiet">{inst} needs a passing result after the failure before bookings can resume.</p>
          {closeError && <p className="bt-label bt-signal-text" role="alert">{closeError.message}</p>}
        </Dialog>
      )}
    </div>
  );
}

function DeviationSkeleton() {
  return <div className="bt-dv" aria-busy="true">
    <Skeleton w="45%" h={42} /><Skeleton h={92} />
    <div className="bt-dv-grid"><Skeleton h={320} /><Skeleton h={420} /></div>
  </div>;
}
