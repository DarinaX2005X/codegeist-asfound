/* The triage under the trace. Affected runs first, grouped the way the manager will hand them
   out; cleared runs below with their reasons, because a cleared run is as much a result. */
import { useState } from 'react';
import type { Parameter, Triaged } from '../domain/triage';
import { fmt, groupBy } from '../domain/triage';
import { FactChip, Person, StateSign, StateWord } from '../components/display';
import { Segmented } from '../components/controls';
import { people, projects } from '../data/sample';
import { clock, day } from './time';

type By = 'person' | 'project' | 'lot';

const lot = (s: string) => {
  const m = /(L117-\d{4}|DS204-\d{4}|PD204-PC-U\d+|TT204-CMO1)/.exec(s);
  return m ? m[1] : s;
};

function short(it: Triaged, p: Parameter) {
  if (it.reasonKind === 'unused') return `Does not use the ${p.short}`;
  if (it.error === null) return it.reason;
  const e = fmt(it.error, p);
  if (it.reasonKind === 'proven') return `${it.point} ${p.unit} proven good after this run`;
  if (it.reasonKind === 'unknown') return `Set point not recorded, worst error ${e} used`;
  if (it.reasonKind === 'over') return `Reads ${e} at ${it.method.setPoint} ${p.unit}, outside`;
  if (it.reasonKind === 'wider') return `${e} at ${it.method.setPoint} ${p.unit} is within the wider tolerance`;
  return `Reads ${e} at ${it.method.setPoint} ${p.unit}, within`;
}

function RunRow({ it, p, focused, onFocus }: { it: Triaged; p: Parameter; focused: boolean; onFocus: (id: string | null) => void }) {
  const s = it.run.samples;
  return (
    <li
      className={`bt-runrow bt-runrow--${it.verdict} ${focused ? 'is-focused' : ''}`}
      onMouseEnter={() => onFocus(it.run.id)}
      onMouseLeave={() => onFocus(null)}
    >
      <div className="bt-runrow__when">
        <span className="bt-strong">{day(it.run.start)}</span>
        <span className="bt-label">{clock(it.run.start)}–{clock(it.run.end)}</span>
      </div>
      <div className="bt-runrow__what">
        <span className="bt-body">{it.method.name}</span>
        <span className="bt-runrow__facts">
          <FactChip kind="samples" title={s.join(', ')}>{s.length === 1 ? s[0] : `${s[0]} and ${s.length - 1} more`}</FactChip>
          <span className="bt-label">{it.run.id}</span>
        </span>
      </div>
      <div className="bt-runrow__tol">
        <span className="bt-label">Method allows</span>
        <span className="bt-strong">{it.method.setPoint === null ? 'Oven not used' : `±${it.method.tolerance.toFixed(p.decimals)} ${p.unit}`}</span>
      </div>
      <div className="bt-runrow__verdict" title={it.reason}>
        <StateWord kind={it.verdict === 'affected' ? 'affected' : 'cleared'}>{it.verdict === 'affected' ? 'Affected' : 'Cleared'}</StateWord>
        <span className="bt-label">{short(it, p)}</span>
      </div>
    </li>
  );
}

export function TriageList({ items, p, focusRun, onFocusRun }: { items: Triaged[]; p: Parameter; focusRun: string | null; onFocusRun: (id: string | null) => void }) {
  const [by, setBy] = useState<By>('person');
  const affected = items.filter((i) => i.verdict === 'affected');
  const cleared = items.filter((i) => i.verdict === 'cleared');
  const key = (i: Triaged) => (by === 'person' ? i.run.person : by === 'project' ? i.run.project : lot(i.run.samples[0]));
  const groups = groupBy(affected, key);
  const owners = new Set(affected.map((i) => `${i.run.person} ${i.run.project}`)).size;

  return (
    <section className="bt-triage" aria-label="Runs in the suspect window">
      <div className="bt-band bt-band--signal">
        <StateSign kind="affected" size={20} />
        <h3 className="bt-heading">{affected.length === 1 ? '1 run affected' : `${affected.length} runs affected`}</h3>
        {affected.length ? <span className="bt-body bt-quiet">{owners === 1 ? 'One issue will go to its owner' : `${owners} issues, one per owner and project`}</span> : null}
        <span className="bt-band__end">
          <Segmented
            label="Group affected runs"
            value={by}
            onChange={(v) => setBy(v as By)}
            options={[{ value: 'person', label: 'Person' }, { value: 'project', label: 'Project' }, { value: 'lot', label: 'Sample lot' }]}
          />
        </span>
      </div>
      {affected.length === 0 ? (
        <p className="bt-body bt-triage__none">No run in the window used a method tighter than the error at its set point. Record the finding; no deviation is needed.</p>
      ) : null}
      {groups.map(([g, list]) => (
        <div className="bt-group" key={g}>
          <div className="bt-group__head">
            {by === 'person' ? <Person name={g} detail={people[g]} /> : (
              <span className="bt-group__title"><span className="bt-strong">{by === 'project' ? g : `Lot ${g}`}</span>{by === 'project' ? <span className="bt-label">{projects[g]}</span> : null}</span>
            )}
            <span className="bt-label">{list.length === 1 ? '1 run' : `${list.length} runs`}, {new Set(list.flatMap((i) => i.run.samples)).size} samples</span>
          </div>
          <ul className="bt-rows">
            {list.map((it) => <RunRow key={it.run.id} it={it} p={p} focused={focusRun === it.run.id} onFocus={onFocusRun} />)}
          </ul>
        </div>
      ))}

      <div className="bt-band bt-band--quiet">
        <StateSign kind="cleared" size={20} />
        <h3 className="bt-heading">{cleared.length === 1 ? '1 run cleared' : `${cleared.length} runs cleared`}</h3>
        <span className="bt-body bt-quiet">Their results stand; the reason is kept in the report</span>
      </div>
      <ul className="bt-rows bt-rows--cleared">
        {cleared.map((it) => <RunRow key={it.run.id} it={it} p={p} focused={focusRun === it.run.id} onFocus={onFocusRun} />)}
      </ul>
    </section>
  );
}
