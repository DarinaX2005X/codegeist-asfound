// When the failed item is a reference standard (or an instrument used to calibrate others), the impact is a chain:
// the standard, the instruments it proved, the instruments proved on those, and the runs that relied on them, each
// with its own window and one plain reason. Drawn with the kit's ReferenceChain from the chain the server computed.
import type { ChainLevel as DLevel, ChainResult } from '@domain/chain';
import { ReferenceChain } from '../../kit/object/ReferenceChain';
import type { ChainLevel as KLevel } from '../../kit/data/sample';
import { day } from '../../kit/object/time';
import { evidenceTitle, type Scene } from './view';
import { toLocal } from './time';

const levelName = (depth: number) => (depth === 0 ? 'Reference standard' : depth === 1 ? 'Checked or calibrated with it' : `Checked on those, level ${depth}`);

function state(l: DLevel): 'out-of-tolerance' | 'in-question' | 'cleared' {
  if (l.status === 'root') return 'out-of-tolerance';
  if (l.status === 'window_open' || l.status === 'beyond_depth_limit') return 'in-question';
  return 'cleared';
}

export function chainLevels(scene: Scene, chain: ChainResult): { levels: KLevel[]; range: [string, string]; affected: number; examined: number; through: string[] } {
  const loc = (iso: string) => toLocal(iso, scene.tz);
  const byDepth = new Map<number, DLevel[]>();
  for (const l of chain.levels) byDepth.set(l.depth, [...(byDepth.get(l.depth) ?? []), l]);
  const startNote = (l: DLevel) => {
    const e = l.startEvidenceId ? scene.evidence.find((x) => x.id === l.startEvidenceId) : null;
    if (e) return `${evidenceTitle(e, scene.instrument.checks)}, ${day(loc(e.measuredAt))}`;
    return l.window?.start ? `Since ${day(loc(l.window.start))}` : undefined;
  };
  const items = (l: DLevel) => ({
    id: l.instrumentId,
    title: l.instrumentName===l.instrumentId?"":l.instrumentName,
    state: state(l),
    from: l.window?.start ? loc(l.window.start) : undefined,
    to: l.window ? loc(l.window.end) : undefined,
    fromNote: startNote(l),
    closedNote: l.closingEvidence ? `Closed by the independent result of ${day(loc(l.closingEvidence.measuredAt))}` : undefined,
    locked: false,
    reason: l.note,
  });
  const levels: KLevel[] = [...byDepth.entries()].sort((a, b) => a[0] - b[0]).map(([d, ls]) => ({ name: levelName(d), items: ls.map(items) } as unknown as KLevel));
  const withRuns = chain.levels.filter((l) => l.assessment && l.assessment.runs.length);
  if (withRuns.length) {
    levels.push({
      name: 'Runs that relied on them',
      items: withRuns.map((l) => ({
        id: `${l.instrumentId} runs`,
        title: `Runs on ${l.instrumentName}`,
        state: l.assessment!.summary.affected ? 'affected' : 'cleared',
        from: l.window?.start ? loc(l.window.start) : undefined,
        to: l.window ? loc(l.window.end) : undefined,
        fromNote: l.window?.start ? `Since ${day(loc(l.window.start))}` : undefined,
        reason: l.assessment!.summary.affected
          ? `${l.assessment!.summary.affected} of ${l.assessment!.runs.length} runs used a method tighter than the worst-case error ${l.instrumentName} may have had.`
          : l.note,
        runs: { affected: l.assessment!.summary.affected, cleared: l.assessment!.summary.cleared },
        count: { n: l.assessment!.runs.length, noun: 'runs' },
      })),
    } as unknown as KLevel);
  }
  const starts = chain.levels.map((l) => l.window?.start).filter((s): s is string => !!s).map((s) => Date.parse(s));
  const ends = chain.levels.map((l) => l.window?.end).filter((s): s is string => !!s).map((s) => Date.parse(s));
  const x0 = Math.min(...starts, Date.now() - 60 * 86400e3) - 10 * 86400e3;
  const x1 = Math.max(...ends, Date.now()) + 5 * 86400e3;
  return {
    levels,
    range: [loc(new Date(x0).toISOString()), loc(new Date(x1).toISOString())],
    affected: chain.totals.affected,
    examined: chain.totals.examined,
    through: chain.levels.filter((l) => l.status === 'window_open').map((l) => l.instrumentId),
  };
}

export function ChainSection({ scene, chain, foundAt }: { scene: Scene; chain: ChainResult; foundAt: string }) {
  const { levels, range } = chainLevels(scene, chain);
  return (
    <section className="bt-stage bt-chainstage" aria-labelledby="chain-title">
      <div className="bt-chainstage__head">
        <h2 id="chain-title" className="bt-heading">What this standard proved, level by level</h2>
        {chain.truncated ? <p className="bt-label">The chain stops at the depth limit; the last level names what to assess by hand.</p> : null}
      </div>
      <ReferenceChain levels={levels} range={range} foundAt={toLocal(foundAt, scene.tz)} />
    </section>
  );
}
