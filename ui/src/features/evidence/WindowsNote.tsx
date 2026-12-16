// Why each window starts where it does, in words, beside the trace: the evidence that last proved each failed point
// and the evidence that was on record but does not prove it. This is what makes a 9-day window believable next to a
// 182-day one.
import type { EvidenceEvent, ImpactAssessment, InstrumentParameter } from '@domain/impact';
import { StateSign } from '../../kit/components/display';
import { day, dayTime } from '../../kit/object/time';
import { evidenceTitle, pointSummaries, type Scene } from './view';
import { decimalsFor, plusMinus, pointLabel, shortName, signed } from './reasons';
import { toLocal } from './time';

export function WindowsNote({ scene, assessment, trigger }: { scene: Scene; assessment: ImpactAssessment; trigger: EvidenceEvent }) {
  const sums = pointSummaries(scene, assessment, trigger);
  const checks = scene.instrument.checks ?? [];
  return (
    <div className="bt-why">
      <div className="bt-why__col">
        <h3 className="bt-strong">Where each window starts</h3>
        <ul className="bt-why__list">
          {sums.map((s) => {
            const p = scene.instrument.parameters.find((x) => x.key === s.parameterKey)!;
            const d = decimalsFor(p);
            const partial = checks.filter((c) => c.covers.some((cv) => cv.parameterKey === p.key && cv.points && s.point !== null && !cv.points.includes(s.point)));
            return (
              <li key={`${s.parameterKey}${s.point}`} className="bt-why__point">
                <p className="bt-why__pt"><span className="bt-figure bt-signal-text">{pointLabel(p, s.point)}</span>{s.error !== null ? <span className="bt-label">read {signed(s.error, p.unit, d)}, limit {plusMinus(p.acceptanceLimit, p.unit, d)}</span> : null}</p>
                <p className="bt-body">
                  {s.start
                    ? <>The window runs {s.days === 1 ? '1 day' : `${s.days} days`}, from the {s.startTitle?.toLowerCase() ?? 'last good evidence'} on {dayTime(s.start)}, the last evidence that proved {pointLabel(p, s.point)} good.</>
                    : <>No evidence on record ever proved {pointLabel(p, s.point)} good, so the window reaches back to the first run on file.</>}
                  {partial.length ? <> {partial.map((c) => c.name).join(' and ')} {partial.length === 1 ? 'tests' : 'test'} {c2(partial[0], p)} only, so {partial.length === 1 ? 'it does' : 'they do'} not count here.</> : null}
                </p>
                <p className="bt-label">{s.affected === 1 ? '1 run affected' : `${s.affected} runs affected`} through this point</p>
              </li>
            );
          })}
        </ul>
        <PassingPoints scene={scene} assessment={assessment} trigger={trigger} />
      </div>
      <div className="bt-why__col">
        <h3 className="bt-strong">On record, but not evidence for this</h3>
        <Ignored scene={scene} assessment={assessment} />
      </div>
    </div>
  );
}

function c2(c: { covers: { parameterKey: string; points: number[] | null }[] }, p: InstrumentParameter) {
  const cv = c.covers.find((x) => x.parameterKey === p.key);
  return cv?.points ? cv.points.map((pt) => pointLabel(p, pt)).join(' and ') : p.label.toLowerCase();
}

function PassingPoints({ scene, assessment, trigger }: { scene: Scene; assessment: ImpactAssessment; trigger: EvidenceEvent }) {
  const lines: string[] = [];
  for (const f of assessment.failures) {
    const p = scene.instrument.parameters.find((x) => x.key === f.parameterKey);
    if (!p) continue;
    const d = decimalsFor(p);
    for (const r of trigger.results.filter((x) => x.parameterKey === p.key && typeof x.asFoundError === 'number')) {
      if (f.failingPoints.some((w) => w.point === r.point)) continue;
      lines.push(`${pointLabel(p, r.point)} read ${signed(r.asFoundError!, p.unit, d)}, inside the limit, so it opens no window`);
    }
  }
  if (!lines.length) return null;
  return <p className="bt-label bt-why__quiet">{lines.join('. ')}.</p>;
}

function Ignored({ scene, assessment }: { scene: Scene; assessment: ImpactAssessment }) {
  const groups = new Map<string, { title: string; times: string[]; covers: string; param: InstrumentParameter }>();
  for (const f of assessment.failures) {
    const p = scene.instrument.parameters.find((x) => x.key === f.parameterKey);
    if (!p) continue;
    for (const e of f.ignoredEvidence) {
      const ev = scene.evidence.find((x) => x.id === e.id);
      const key = `${e.checkCode ?? 'cal'}|${p.key}`;
      const title = evidenceTitle({ kind: ev?.kind ?? 'check', checkCode: e.checkCode ?? undefined }, scene.instrument.checks);
      const coversWhat = ev ? ev.covers.map((c) => scene.instrument.parameters.find((x) => x.key === c.parameterKey)?.label.toLowerCase() ?? c.parameterKey).join(' and ') : '';
      const g = groups.get(key) ?? { title, times: [], covers: coversWhat, param: p };
      g.times.push(toLocal(e.measuredAt, scene.tz));
      groups.set(key, g);
    }
  }
  if (!groups.size) return <p className="bt-body bt-quiet">Every passing result in the window measured this parameter.</p>;
  return (
    <ul className="bt-why__list">
      {[...groups.values()].map((g) => {
        const times = g.times.sort();
        return (
          <li key={g.title} className="bt-why__ignored">
            <StateSign kind="outside" size={16} />
            <p className="bt-body">
              <span className="bt-strong">{g.title}</span> passed {times.length === 1 ? `on ${day(times[0])}` : `${times.length} times between ${day(times[0])} and ${day(times[times.length - 1])}`}.
              {' '}{g.covers ? `It tests ${g.covers}, not the ${shortName(g.param)}, so it cannot shorten the window.` : `It does not test the ${shortName(g.param)}, so it cannot shorten the window.`}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
