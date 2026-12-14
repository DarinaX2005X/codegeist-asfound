/* Impact of a failed reference standard: the chain from the weight to the runs, level by level,
   each with its own window and reason. One deviation carries the whole chain. */
import { AppBar } from './AppBar';
import { ReferenceChain } from '../object/ReferenceChain';
import { Button } from '../components/controls';
import { Icon } from '../components/Icon';
import { chain, chainFound } from '../data/sample';
import { dayTime } from '../object/time';

export function ChainScreen() {
  const items = chain.flatMap((l) => l.items);
  const affectedRuns = items.filter((i) => i.state === 'affected').reduce((s, i) => s + (i.count?.n ?? 0), 0);
  const questioned = items.filter((i) => i.state === 'in-question');
  return (
    <div className="bt-screen bt-impact">
      <AppBar value="board" />
      <main className="bt-impact__main">
        <nav className="bt-crumbs bt-label" aria-label="Breadcrumb">
          <a href="#board" className="bt-crumbs__a">Reference standards</a>
          <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
          <span>CW-100-02</span>
        </nav>
        <header className="bt-impact__head">
          <div className="bt-impact__id">
            <p className="bt-tag">CW-100-02</p>
            <h1 className="bt-title">Check weight found +0.45 mg off at recalibration</h1>
            <dl className="bt-impact__facts">
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Standard</dt><dd>100 g, class E2, allows ±0.16 mg</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Report</dt><dd>{chainFound.ref}</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Measured</dt><dd>{dayTime(chainFound.at)}</dd></div>
            </dl>
          </div>
          <div className="bt-impact__figure">
            <p className="bt-display bt-signal-text">{affectedRuns}</p>
            <div>
              <p className="bt-strong">runs affected</p>
              <p className="bt-label">through {questioned.map((q) => q.id).join(' and ')}, which this weight was used to prove</p>
            </div>
          </div>
        </header>

        <section className="bt-stage" aria-label="Reference chain">
          <ReferenceChain levels={chain} range={['2026-01-01T00:00', '2026-12-31T00:00']} foundAt={chainFound.at} />
        </section>

        <div className="bt-chain__act">
          <p className="bt-body bt-quiet">One deviation carries every level: issues for the run owners, a re-check request for each instrument in question and one impact assessment for QA.</p>
          <Button variant="primary" size="l">Open deviation for the chain</Button>
        </div>
      </main>
    </div>
  );
}
