// Deviations (02.3): what still needs someone comes first, in a band of its own; closed ones below as the record.
// Each row says what failed, who still has runs to decide, and whether anything could not be created.
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '../../kit/components/controls';
import { Notice, Skeleton, StateSign, StateWord } from '../../kit/components/display';
import { ErrorScale, DecisionTicks } from '../../kit/object/Deviation';
import { plainU, plusMinusU, signedU } from '../../../../src/report/format';
import { Icon } from '../../kit/components/Icon';
import { useLab } from '../../app/lab';
import { Link, useRouter } from '../../app/router';
import type { ScreenProps } from '../../app/App';
import {
  affectedOf, decidedOf, groupByOwner, instrumentName, labTimeZone, listDeviations, personName, runLines, projectName, paramFor, nb, needsAdvance,
  shortWhen, unwrapList, type AppErrorShape, type DeviationFull,
} from '../deviation/model';
import '../deviation/deviation.css';
import './deviations.css';

const IssuePreview = import.meta.env.DEV ? lazy(() => import('../../issue-context')) : null;

export default function Deviations(props: ScreenProps) {
  // Development only: `/deviations?preview=issue` shows the Jira issue panel at its real width outside Jira.
  if (IssuePreview && props.query.get('preview') === 'issue') {
    return <div className="bt-dl-preview"><Suspense fallback={null}><IssuePreview /></Suspense></div>;
  }
  return <DeviationList />;
}

function DeviationList() {
  const { labId, info } = useLab();
  const { navigate } = useRouter();
  const tz = labTimeZone(info);
  const [list, setList] = useState<DeviationFull[] | null>(null);
  const [error, setError] = useState<AppErrorShape | null>(null);
  const [tick, setTick] = useState(0);
  const [filter, setFilter] = useState<'all'|'open'|'closed'>('all');
  const [query, search] = useState('');

  useEffect(() => {
    let live = true;
    setError(null);
    listDeviations(labId).then((r) => {
      if (!live) return;
      if (r.ok) setList(unwrapList(r.data)); else { setError(r.error); setList([]); }
    });
    return () => { live = false; };
  }, [labId, tick]);

  if (!list) {
    return (
      <section className="bt-dl" aria-busy="true">
        <Skeleton w={200} h={34} />
        <Skeleton h={56} />
        <Skeleton h={96} />
        <Skeleton h={96} />
      </section>
    );
  }

  const matching = list.filter(d => {
    if (!query.trim()) return true;
    const terms = [d.number, instrumentName(d), d.view?.instrument?.name,
      ...d.artifacts.map(a => a.externalKey),
      ...d.runs.flatMap(r => [r.bookingId, personName(d,r.ownerId), r.projectKey, projectName(d,r.projectKey)]),
      ...(d.view?.failures ?? []).map(f => f.label)].join(' ').toLowerCase();
    return query.toLowerCase().trim().split(/\s+/).every(term => terms.includes(term));
  });
  const open = matching.filter(d => d.status !== 'closed').sort((a,b) => Date.parse(b.openedAt)-Date.parse(a.openedAt));
  const closed = matching.filter(d => d.status === 'closed').sort((a,b) =>
    Date.parse(b.closedAt ?? b.openedAt) - Date.parse(a.closedAt ?? a.openedAt));
  const rows = filter === 'all' ? open.concat(closed) : filter === 'open' ? open : closed;

  return (
    <section className="bt-dl" aria-labelledby="dl-title">
      <div className="bt-dl-title">
        <h1 id="dl-title" className="bt-title">Deviations</h1>
        <Button icon="bench" onClick={() => navigate('/board')}>View instruments</Button>
      </div>
      {error ? (
        <Notice tone="caution" title="Deviations could not load" action={<Button onClick={() => setTick(t => t+1)}>Try again</Button>}>{error.message}</Notice>
      ) : !list.length ? (
        <div className="bt-dl-empty">
          <StateSign kind="in-tolerance" size={32} />
          <div>
            <h2 className="bt-heading">No deviations yet</h2>
            <p className="bt-body bt-quiet">Open a failed check or calibration from an instrument to review the affected runs. Once you open a deviation, you can track each owner’s decisions here.</p>
          </div>
        </div>
      ) : (
        <div className="bt-dl-book">
          <div className="bt-dl-tools">
            <div className="bt-dl-filters" role="group" aria-label="Filter deviations">
              {(['all','open','closed'] as const).map((key,i) => (
                <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key}>
                  {['All','Open','Closed'][i]} <span>{[matching,open,closed][i].length}</span>
                </button>
              ))}
            </div>
            <input type="search" className="af-review-search" value={query} onChange={e=>search(e.target.value)}
              aria-label="Search by deviation, instrument, Jira key, run or owner" placeholder="Find an instrument, issue or owner" />
          </div>
          <span role="status" className="bt-visually-hidden">{rows.length} deviations</span>
          {rows.length ? (
            <>
              <div className="bt-dl-columns bt-label" aria-hidden="true">
                <span>Deviation</span><span>Calibration finding</span><span>Owner decisions</span>
              </div>
              <ul>{rows.map(d => <Row key={d.id} d={d} tz={tz} />)}</ul>
            </>
          ) : (
            <div className="bt-dl-empty">
              <p>{query.trim() ? 'No matching deviations.' : `No ${filter} deviations.`}</p>
              <Button variant="secondary" onClick={() => {search(''); setFilter('all');}}>Show all</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Row({ d, tz }: { d: DeviationFull; tz: string }) {
  const closed = d.status === 'closed';
  const affected = affectedOf(d);
  const decided = decidedOf(d).length;
  const left = affected.length - decided;
  const failed = d.artifacts.filter(a => a.status === 'failed').length;
  const waiting = groupByOwner(runLines(d).filter(l => l.run.verdict === 'affected' && !l.run.disposition));
  const f = d.view?.failures?.[0];
  const point = f?.failingPoints[0];
  const more = (d.view?.failures ?? []).reduce((n,x)=>n+x.failingPoints.length,0)-1;
  const summary = (['retest','accept','discard'] as const).map((key,i) => {
    const count = affected.filter(r=>r.disposition === key).length;
    return count ? `${count} ${['for retest','accepted','discarded'][i]}` : '';
  }).filter(Boolean).join(', ');

  return (
    <li>
      <Link to={`/deviation/${encodeURIComponent(d.id)}?lab=${d.labId}`} className={`bt-dl-row ${closed ? 'is-closed' : ''}`}>
        <span className="bt-dl-id">
          <span className="bt-figure">{d.number}</span>
          <StateWord kind={closed ? 'cleared' : 'affected'}>{closed ? 'Closed' : needsAdvance(d) ? 'Opening' : 'Open'}</StateWord>
          <span className="bt-label">{closed && d.closedAt ? shortWhen(d.closedAt,tz) : shortWhen(d.openedAt,tz)}</span>
        </span>
        <span className="bt-dl-finding">
          <span className="bt-dl-datum">
            <span className="bt-tag">{instrumentName(d)}</span>
            {f && point && <>
              <span>{f.label}{point.point !== null && ` at ${nb(plainU(point.point,paramFor(d,f.parameterKey).pointUnit))}`}</span>
              {more > 0 && <span className="bt-label">and {more} more {more===1 ? 'point' : 'points'}</span>}
            </>}
          </span>
          {f && point?.error != null && <span className="bt-dl-reading">
            <span className="bt-figure">{nb(signedU(point.error,f.unit))}</span>
            <ErrorScale error={point.error} limit={f.acceptanceLimit}/>
            <span className="bt-label">Limit {nb(plusMinusU(f.acceptanceLimit,f.unit))}</span>
          </span>}
        </span>
        <span className="bt-dl-work">
          <span className="bt-dl-progress">
            {affected.length > 0 && <DecisionTicks runs={affected} />}
            <strong>{left ? `${left} ${left===1?'run needs':'runs need'} a decision` : closed
              ? `${decided} ${decided===1?'run':'runs'} decided` : needsAdvance(d) ? 'Creating linked work' : 'Ready to close'}</strong>
          </span>
          {waiting.length > 0 ? <span className="bt-dl-people">
            {waiting.map(g => <span key={JSON.stringify([g.ownerId,g.projectKey])}>
              {personName(d,g.ownerId)} <span className="bt-label">{g.projectKey}</span>
              <span className="bt-label">{g.lines.length} left</span>
            </span>)}
          </span> : <span className="bt-label">{summary || 'No runs require review'}</span>}
          {failed > 0 && <span className="bt-label bt-signal-text">{failed} {failed===1?'link':'links'} failed</span>}
        </span>
        <Icon name="chevron" size={18} className="bt-dl-chevron"/>
      </Link>
    </li>
  );
}
