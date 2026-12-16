// Every run in the window with its verdict and the reason in a sentence. Affected runs come grouped the way they
// will be handed out (one Jira issue per owner and project, with the samples); cleared runs follow, grouped by why
// they stand, with the same rows and the same weight of explanation: the cleared list is part of the record too.
import { useMemo, useState } from 'react';
import type { Booking, EvidenceEvent, ImpactAssessment, RunVerdict } from '@domain/impact';
import { Button, Segmented } from '../../kit/components/controls';
import { FactChip, Person, StateSign, StateWord } from '../../kit/components/display';
import { clock, day } from '../../kit/object/time';
import type { ReasonKind } from '../../kit/domain/triage';
import { reasonCtx, reasonFor, personName, projectName, methodName, type Scene } from './view';
import { reasonKind, reasonSentence } from './reasons';
import { toLocal } from './time';

type By = 'owner' | 'project';

interface Row { v: RunVerdict; b: Booking | undefined; kind: ReasonKind; sentence: string }

const clearedTitle: Partial<Record<ReasonKind, string>> = {
  within: 'Read inside the method’s tolerance at its set point',
  wider: 'The method allows more than the error',
  unused: 'The method does not use this parameter',
  proven: 'Its point was proven good after the run',
};

export function RunLedger({ scene, assessment, trigger, paramKey, focusRun, onFocusRun }: {
  scene: Scene; assessment: ImpactAssessment; trigger: EvidenceEvent; paramKey: string;
  focusRun: string | null; onFocusRun: (id: string | null) => void;
}) {
  const [by, setBy] = useState<By>('owner');
  const param = scene.instrument.parameters.find((p) => p.key === paramKey)!;
  const rows: Row[] = useMemo(() => {
    const byId = new Map(scene.bookings.map((b) => [b.id, b]));
    return assessment.runs.map((v) => {
      const r = reasonFor(v, paramKey);
      const p = scene.instrument.parameters.find((x) => x.key === r.parameterKey) ?? param;
      return { v, b: byId.get(v.bookingId), kind: reasonKind(r), sentence: reasonSentence(r, reasonCtx(scene, p, trigger, v.methodId)) };
    });
  }, [scene, assessment, trigger, paramKey, param]);

  const affected = rows.filter((r) => r.v.verdict === 'affected');
  const cleared = rows.filter((r) => r.v.verdict === 'cleared');
  const pairs = new Set(affected.map((r) => `${r.v.ownerId}|${r.v.projectKey}`)).size;
  const groups = groupBy(affected, (r) => (by === 'owner' ? `${r.v.ownerId}|${r.v.projectKey}` : r.v.projectKey));
  const clearedGroups = groupBy(cleared, (r) => r.kind);
  const unit = param.label.replace(/\s+temperature$/i, '').toLowerCase();

  return (
    <section className="bt-triage bt-ledger2" aria-label="Runs in the window">
      <div className="bt-band bt-band--signal">
        <StateSign kind="affected" size={20} />
        <h2 className="bt-heading">{affected.length === 1 ? '1 run affected' : `${affected.length} runs affected`}</h2>
        {affected.length ? <span className="bt-body bt-quiet">{pairs === 1 ? 'One issue goes to its owner' : `${pairs} issues, one per owner and project`}</span> : null}
        {affected.length ? (
          <span className="bt-band__end">
            <Segmented label="Group affected runs" value={by} onChange={(v) => setBy(v as By)} options={[{ value: 'owner', label: 'Owner' }, { value: 'project', label: 'Project' }]} />
          </span>
        ) : null}
      </div>
      {affected.length === 0 ? (
        <p className="bt-body bt-triage__none">No run in the window used a method tighter than the error at its set point. The result is kept with every run’s reason below; no deviation is needed.</p>
      ) : null}
      {groups.map(([g, list]) => {
        const samples = [...new Set(list.flatMap((r) => r.v.samples))];
        const first = list[0].v;
        return (
          <div className="bt-group" key={g}>
            <div className="bt-group__head">
              {by === 'owner' ? (
                <Person name={personName(scene, first.ownerId)} detail={`${first.projectKey}, ${projectName(scene, first.projectKey) ?? 'project'}`} />
              ) : (
                <span className="bt-group__title"><span className="bt-strong">{g}</span><span className="bt-label">{projectName(scene, g) ?? ''}</span></span>
              )}
              <SampleList samples={samples} runs={list.length} />
            </div>
            <ul className="bt-rows">
              {list.map((r) => <LedgerRow key={r.v.bookingId} r={r} scene={scene} focused={focusRun === r.v.bookingId} onFocus={onFocusRun} />)}
            </ul>
          </div>
        );
      })}

      <div className="bt-band bt-band--quiet">
        <StateSign kind="cleared" size={20} />
        <h2 className="bt-heading">{cleared.length === 1 ? '1 run cleared' : `${cleared.length} runs cleared`}</h2>
        <span className="bt-body bt-quiet">Within the screening rules. Review each reason before release.</span>
      </div>
      {cleared.length === 0 ? <p className="bt-body bt-triage__none">Every run in the window is affected.</p> : null}
      {clearedGroups.map(([kind, list]) => (
        <ClearedGroup key={kind} title={(clearedTitle[kind as ReasonKind] ?? 'Cleared').replace('this parameter', `the ${unit}`)} list={list} scene={scene} focusRun={focusRun} onFocusRun={onFocusRun} />
      ))}
    </section>
  );
}

function ClearedGroup({ title, list, scene, focusRun, onFocusRun }: { title: string; list: Row[]; scene: Scene; focusRun: string | null; onFocusRun: (id: string | null) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 4);
  return (
    <div className="bt-group">
      <div className="bt-group__head">
        <span className="bt-strong">{title}</span>
        <span className="bt-label">{list.length === 1 ? '1 run' : `${list.length} runs`}</span>
      </div>
      <ul className="bt-rows">
        {shown.map((r) => <LedgerRow key={r.v.bookingId} r={r} scene={scene} focused={focusRun === r.v.bookingId} onFocus={onFocusRun} />)}
      </ul>
      {list.length > 4 ? (
        <Button variant="quiet" className="bt-ledger2__more" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>
      ) : null}
    </div>
  );
}

function SampleList({ samples, runs }: { samples: string[]; runs: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bt-ledger2__samples">
      <button type="button" className="bt-ledger2__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="bt-label">{runs === 1 ? '1 run' : `${runs} runs`}, {samples.length === 1 ? '1 sample' : `${samples.length} samples`}</span>
      </button>
      {open ? (
        <ul className="bt-ledger2__samplelist" aria-label="Samples">
          {samples.map((s) => <li key={s} className="bt-label">{s}</li>)}
        </ul>
      ) : null}
    </div>
  );
}

function LedgerRow({ r, scene, focused, onFocus }: { r: Row; scene: Scene; focused: boolean; onFocus: (id: string | null) => void }) {
  const s = r.v.samples;
  const start = toLocal(r.v.start, scene.tz);
  const end = toLocal(r.v.end, scene.tz);
  const affected = r.v.verdict === 'affected';
  return (
    <li
      className={`bt-ledrow bt-ledrow--${r.v.verdict} ${focused ? 'is-focused' : ''}`}
      onMouseEnter={() => onFocus(r.v.bookingId)}
      onMouseLeave={() => onFocus(null)}
    >
      <div className="bt-ledrow__when">
        <span className="bt-strong">{day(start)}</span>
        <span className="bt-label">{clock(start)}–{clock(end)}</span>
      </div>
      <div className="bt-ledrow__what">
        <span className="bt-body">{methodName(scene, r.v.methodId) ?? 'No method recorded'}</span>
        <span className="bt-runrow__facts">
          <FactChip kind="person">{personName(scene, r.v.ownerId)}</FactChip>
          {s.length ? <FactChip kind="samples" title={s.join(', ')}>{s.length === 1 ? s[0] : `${s[0]} and ${s.length - 1} more`}</FactChip> : null}
          <span className="bt-label">{r.v.bookingId}</span>
        </span>
      </div>
      <div className="bt-ledrow__verdict">
        <StateWord kind={affected ? 'affected' : 'cleared'}>{affected ? 'Affected' : 'Cleared'}</StateWord>
      </div>
      <p className="bt-ledrow__reason bt-body">{r.sentence}</p>
    </li>
  );
}

function groupBy<T>(list: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of list) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m.entries()];
}
