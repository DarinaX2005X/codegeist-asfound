/* Impact of a failed reference standard (SAMPLE-LAB scenario S5): the chain from the weight to
   the runs, level by level, each with its own window and reason. One deviation carries it all. */
import { AppBar } from './AppBar';
import { ReferenceChain, chainTotals } from '../object/ReferenceChain';
import { Button } from '../components/controls';
import { Icon } from '../components/Icon';
import { chain, chainFound } from '../data/sample';
import { dayTime } from '../object/time';

export function ChainScreen() {
  const totals = chainTotals(chain);
  return (
    <div className="bt-screen bt-impact">
      <AppBar value="board" />
      <main className="bt-impact__main">
        <nav className="bt-crumbs bt-label" aria-label="Breadcrumb">
          <a href="#board" className="bt-crumbs__a">Reference standards</a>
          <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
          <span>W-010</span>
        </nav>
        <header className="bt-impact__head">
          <div className="bt-impact__id">
            <p className="bt-tag">W-010</p>
            <h1 className="bt-title">Check weight found +0.18&nbsp;mg off at recalibration</h1>
            <dl className="bt-impact__facts">
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Weight</dt><dd>10 g, class E2, allows ±0.05 mg</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Measured</dt><dd>{dayTime(chainFound.at)}</dd></div>
              <div className="bt-kv bt-kv--stack"><dt className="bt-label">Recorded</dt><dd>{dayTime(chainFound.recorded)}</dd></div>
            </dl>
          </div>
          <div className="bt-impact__figure">
            <p className="bt-display bt-signal-text">{totals.affected}</p>
            <div>
              <p className="bt-strong">runs affected</p>
              <p className="bt-label">out of {totals.examined} examined, through {totals.through.join(' and ')}</p>
            </div>
          </div>
        </header>

        <section className="bt-stage" aria-label="Reference chain">
          <ReferenceChain levels={chain} range={['2026-10-01T00:00', '2026-12-16T00:00']} foundAt={chainFound.at} />
        </section>

        <div className="bt-chain__act">
          <p className="bt-body bt-quiet">One deviation carries every level: an issue for each owner and project, a request to replace the weight and one impact assessment for QA with the chain drawn level by level.</p>
          <Button variant="primary" size="l">Open deviation for the chain</Button>
        </div>
      </main>
    </div>
  );
}
