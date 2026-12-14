/*
  The reference chain: when a lab's own standard fails, what it proved is in question, level by
  level. Each level is a row band; each item stands on the same time axis as every trace, with
  its own window bar from the last evidence that did not depend on the failed item. The state
  sign and the reason say why it is at this level; one action resolves an item in question.
*/
import type { ChainItem, ChainLevel } from '../data/sample';
import { StateWord, type StateKind } from '../components/display';
import { Button } from '../components/controls';
import { day, t } from './time';

const word: Record<ChainItem['state'], string> = {
  'out-of-tolerance': 'Out of tolerance',
  'in-question': 'In question',
  affected: 'Affected',
  cleared: 'Cleared',
};
const sign: Record<ChainItem['state'], StateKind> = {
  'out-of-tolerance': 'out-of-tolerance',
  'in-question': 'overdue',
  affected: 'affected',
  cleared: 'cleared',
};

export function ReferenceChain({ levels, range, foundAt }: { levels: ChainLevel[]; range: [string, string]; foundAt: string }) {
  const x0 = t(range[0]);
  const x1 = t(range[1]);
  const pct = (iso: string) => Math.max(0, Math.min(100, ((t(iso) - x0) / (x1 - x0)) * 100));
  const months: string[] = [];
  const d = new Date(x0);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  for (; d.getTime() <= x1; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 10));

  return (
    <div className="bt-chain" role="list" aria-label="Reference chain">
      <div className="bt-chain__axis" aria-hidden="true">
        <span />
        <div className="bt-chain__scale">
          {months.map((m) => (
            <span key={m} style={{ left: `${pct(m)}%` }}>{new Date(`${m}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</span>
          ))}
          <span className="bt-chain__found" style={{ left: `${pct(foundAt)}%` }}>Found {day(foundAt)}</span>
        </div>
      </div>
      {levels.map((level, li) => (
        <section className={`bt-chain__level bt-chain__level--${li}`} key={level.name} role="listitem" aria-label={level.name}>
          <h3 className="bt-chain__name bt-label"><span className="bt-chain__step" aria-hidden="true">{li + 1}</span>{level.name}</h3>
          {level.items.map((it) => (
            <div className={`bt-chain__item bt-chain__item--${it.state}`} key={it.id}>
              <div className="bt-chain__id">
                <div className="bt-chain__idrow">
                  <span className="bt-tag">{it.id}</span>
                  <StateWord kind={sign[it.state]}>{word[it.state]}</StateWord>
                </div>
                <span className="bt-body">{it.title}</span>
              </div>
              <div className="bt-chain__lane">
                <span className="bt-chain__found-line" style={{ left: `${pct(foundAt)}%` }} aria-hidden="true" />
                {it.from ? (
                  <span className="bt-chain__bar" style={{ left: `${pct(it.from)}%`, width: `${pct(foundAt) - pct(it.from)}%` }}>
                    <span className="bt-chain__from bt-label">{it.fromNote}</span>
                  </span>
                ) : null}
                <p className="bt-label bt-chain__reason">{it.reason}</p>
              </div>
              <div className="bt-chain__end">
                {it.count ? (
                  <p className="bt-chain__count"><span className="bt-figure">{it.count.n}</span> <span className="bt-label">{it.count.noun}</span></p>
                ) : null}
                {it.action ? <Button variant="secondary">{it.action}</Button> : null}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
