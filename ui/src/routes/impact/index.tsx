// Impact of a result. Two states of one screen:
//   /impact/new?instrument=HPLC-3  the result being typed: the engine (src/domain/impact.ts) runs in the browser on
//                                  every keystroke, the window opens and the verdicts and counts move;
//   /impact/<eventId>              the saved result with the server's stored assessment, the evidence used and not
//                                  used, every run with its reason, and the one action that opens the deviation.
// Saving a failing result turns the first into the second in place (same composition, the fields settle into the
// recorded values). A passing result is saved as evidence and says so.
import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { assessImpact, ImpactInputError, type EvidenceEvent, type ImpactAssessment } from '@domain/impact';
import { traceChain, hasChain, type ChainResult } from '@domain/chain';
import type { ScreenProps } from '../../app/App';
import { call, type AppErrorShape } from '../../app/api';
import { useLab } from '../../app/lab';
import { Link, useRouter } from '../../app/router';
import { Button, Segmented } from '../../kit/components/controls';
import { Notice, Skeleton } from '../../kit/components/display';
import { Icon } from '../../kit/components/Icon';
import { EvidenceTrace, LegendItem } from '../../kit/object/EvidenceTrace';
import { day, dayTime } from '../../kit/object/time';
import { ready } from '../../features/evidence/dev';
import { certificateFromNote, type ImpactInputs, type ImpactView, type InstrumentDetail, type RecordResult } from '../../features/evidence/model';
import { evidenceTitle, pickTraced, traceView, type Scene } from '../../features/evidence/view';
import { fieldErrorsFromServer, pointKey, validate, type Draft, type Side } from '../../features/evidence/draft';
import { CertificateFields, CertificateRecord } from '../../features/evidence/CertificateFields';
import { RunLedger } from '../../features/evidence/RunLedger';
import { WindowsNote } from '../../features/evidence/WindowsNote';
import { OpenDeviationPanel, SavePanel } from '../../features/evidence/ActionPanel';
import { ChainSection, chainLevels } from '../../features/evidence/ChainSection';
import { decimalsFor, pointLabel, shortName, signed } from '../../features/evidence/reasons';
import { localForField, localNow, toLocal } from '../../features/evidence/time';
import '../../features/evidence/evidence.css';

export default function ImpactRoute({ params, query }: ScreenProps) {
  return params.eventId === 'new'
    ? <DraftImpact instrumentId={query.get('instrument') ?? ''} kind={query.get('kind') === 'check' ? 'check' : 'calibration'} />
    : <SavedImpact eventId={params.eventId} />;
}

const chainOf = (a: ImpactAssessment | null): ChainResult | null => {
  const c = (a as { chain?: ChainResult | null } | null)?.chain;
  return c && hasChain(c) ? c : null;
};

/* ------------------------------------------------------------------ the result being typed */

interface DraftData { detail: InstrumentDetail; inputs: ImpactInputs }

function DraftImpact({ instrumentId, kind }: { instrumentId: string; kind: 'calibration' | 'check' }) {
  const { labId } = useLab();
  const { navigate,query } = useRouter();
  const [data, setData] = useState<DraftData | null>(null);
  const [loadError, setLoadError] = useState<AppErrorShape | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [refs,setRefs]=useState('');
  const [side, setSide] = useState<Side>('found');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [passed, setPassed] = useState<{ message: string } | null>(null);

  const load = useCallback(async () => {
    await ready;
    setLoadError(null);
    const d = await call<InstrumentDetail>('instrument.get', { labId, id: instrumentId });
    if (!d.ok) { setLoadError(d.error); return; }
    const visit = d.data.instrument.pendingVisit;
    const measuredAt = visit?.measuredAt ?? new Date().toISOString();
    const i = await call<ImpactInputs>('impact.inputs', { labId, instrumentId, measuredAt });
    if (!i.ok) { setLoadError(i.error); return; }
    setData({ detail: d.data, inputs: i.data });
    setDraft((cur)=>{
      if(cur)return cur;
      const initial=initialDraft(d.data,kind);
      const selected=query.get('oven');
      if(labId==='sample' && instrumentId==='HPLC-3' && selected && ['1.2','1.4','2.2'].includes(selected) && initial.values.column_oven_temp?.['40']) initial.values.column_oven_temp['40'].found='+'+selected;
      return initial;
    });
  }, [labId, instrumentId, kind]);
  useEffect(() => { void load(); }, [load]);

  const tz = data?.detail.timeZone ?? 'UTC';
  const visitId = data?.detail.instrument.pendingVisit?.evidenceId ?? null;
  const scene: Scene | null = useMemo(() => (data ? {
    tz,
    instrument: { ...data.inputs.instrument, checks: data.detail.instrument.checks },
    evidence: data.inputs.evidence,
    bookings: data.inputs.bookings,
    methods: data.inputs.methods,
    people: data.detail.people,
    projects: data.detail.projects ?? [],
  } : null), [data, tz]);

  const typed = useDeferredValue(draft);
  const checked = useMemo(() => {
    if (!typed || !scene) return null;
    return validate(typed, scene.instrument.parameters, scene.instrument.checks ?? [], {
      instrumentId, labId, tz, id: typed.kind === 'calibration' && visitId ? visitId : 'draft', now: Date.now(),
    });
  }, [typed, scene, instrumentId, labId, tz, visitId]);

  const live = useMemo((): { assessment: (ImpactAssessment & {chain?:ChainResult}) | null; passing: boolean } => {
    if (!checked?.trigger || !data) return { assessment: null, passing: false };
    try {
      const assessedAt = new Date().toISOString();
      const a = assessImpact({ ...data.inputs, trigger:checked.trigger, assessedAt });
      const refs = data.inputs.references;
      if(!refs) return {assessment:a,passing:false};
      const chain=traceChain({...refs,evidence:[...refs.evidence,...data.inputs.evidence],
        root:{instrument:data.inputs.instrument,trigger:checked.trigger,assessment:a}, methods:data.inputs.methods,assessedAt});
      return {assessment:{...a,chain},passing:false};
    } catch (e) {
      if (e instanceof ImpactInputError && e.code === 'trigger_not_failing') return { assessment: null, passing: true };
      return { assessment: null, passing: false };
    }
  }, [checked, data]);

  if (loadError) {
    return (
      <section className="bt-empty">
        <h1 className="bt-title">The result form could not open</h1>
        <Notice tone="caution" title={loadError.message} action={<Button onClick={() => void load()}>Try again</Button>}>Nothing was recorded.</Notice>
      </section>
    );
  }
  if (!data || !draft || !scene || !checked) return <ImpactSkeleton />;

  const linked=chainOf(live.assessment);
  const errors = { ...checked.errors, ...serverErrors };
  const trigger = checked.trigger;
  const instrument = data.detail.instrument;
  const notReady = !trigger
    ? (checked.errors.measured ? 'Enter when the values were measured.' : Object.keys(checked.errors).length ? 'Fix the values marked in red.' : 'Enter at least one value from the certificate.')
    : Object.keys(checked.errors).length ? 'Fix the values marked in red.' : null;

  const save = async () => {
    if (!trigger || saving || typed!==draft) return;
    setSaving(true);
    setSaveError(null);
    setServerErrors({});
    const r = await call<RecordResult>('evidence.record', {
      labId, instrumentId, kind: draft.kind, checkCode: draft.kind === 'check' ? draft.checkCode : undefined,
      measuredAt: trigger.measuredAt, covers: trigger.covers, results: trigger.results,
      outcome: trigger.results.length ? undefined : trigger.outcome,
      usedReferenceIds: refs.split(',').map(s=>s.trim()).filter(Boolean),
      certificateRef: draft.certificateRef.trim() || undefined,
      visitId: draft.kind === 'calibration' && visitId ? visitId : undefined,
    });
    setSaving(false);
    if (!r.ok) {
      const fe = fieldErrorsFromServer(r.error.field, r.error.message);
      setServerErrors(fe);
      setSaveError(Object.keys(fe).length && !fe.form ? 'One value needs fixing.' : r.error.message);
      return;
    }
    if (r.data.assessment) {
      navigate(`/impact/${encodeURIComponent(r.data.event.id)}`, { replace: true });
      return;
    }
    const p0 = scene.instrument.parameters.find((p) => trigger.results.some((x) => x.parameterKey === p.key));
    setPassed({ message: r.data.message ?? (p0 ? `${p0.label} is inside its limit at every point measured. Recorded as passing evidence.` : 'Recorded as passing evidence.') });
  };

  return (
    <ImpactLayout
      scene={scene}
      trigger={trigger}
      assessment={live.assessment}
      passing={live.passing}
      title={titleFor(scene, trigger, live.assessment, live.passing, draft)}
      facts={[
        { k: 'Instrument', v: instrument.model || instrument.name },
        ...(instrument.pendingVisit ? [{ k: 'Visit', v: `${dayTime(toLocal(instrument.pendingVisit.measuredAt, tz))}` }] : []),
      ]}
      fields={(
        <><CertificateFields
          draft={draft}
          params={scene.instrument.parameters}
          checks={scene.instrument.checks ?? []}
          errors={errors}
          side={side}
          onSide={setSide}
          onChange={(d) => { setDraft(d.kind!==draft.kind ? initialDraft(data.detail,d.kind) : d); setServerErrors({}); setPassed(null); }}
          tzLabel={`Lab time, ${tz.split('/').pop()?.replace(/_/g, ' ')}`}
          fixedVisit={draft.kind==='calibration' && !!visitId}
          locked={saving || !!passed}
        />
        <details className="af-refs"><summary className="bt-label">Reference instruments used {refs && ' · '+refs}</summary>
        <label className="bt-label">IDs, separated by commas <input disabled={saving||!!passed} value={refs} placeholder="W-010, BAL-1" onChange={e=>setRefs(e.target.value)}/></label></details></>
      )}
      banner={passed ? (
        <Notice title="Recorded as passing evidence" action={<Button onClick={() => navigate(`/instrument/${encodeURIComponent(instrumentId)}`)}>Back to {instrumentId}</Button>}>
          {passed.message}
        </Notice>
      ) : null}
      panel={passed ? null : (
        <SavePanel
          passing={live.passing}
          affected={linked?.totals.affected ?? live.assessment?.summary.affected ?? 0}
          examined={linked?.totals.examined ?? live.assessment?.runs.length ?? 0}
          ready={!notReady && typed===draft}
          reason={notReady}
          pending={saving}
          onSave={save}
          error={saveError}
        />
      )}
      chain={linked && trigger ? <ChainSection scene={scene} chain={linked} foundAt={trigger.measuredAt} /> : null}
      draft
    />
  );
}

function initialDraft(d: InstrumentDetail, kind: 'calibration' | 'check'): Draft {
  const i = d.instrument;
  const visit = i.pendingVisit
    ? (d.evidence.find((e) => e.id === i.pendingVisit!.evidenceId) as (EvidenceEvent & { note?: string; certificateRef?: string }) | undefined)
    : undefined;
  const cert = kind === 'calibration' ? certificateFromNote(visit?.note) : null;
  const f = (v: number | null | undefined) => (typeof v === 'number' ? `${v > 0 ? '+' : ''}${v}` : '');
  const values: Draft['values'] = {};
  for (const p of i.parameters) {
    values[p.key] = {};
    for (const pt of p.points.length ? p.points : [null]) {
      const c = cert?.find((x) => x.parameterKey === p.key && x.point === pt);
      values[p.key][pointKey(pt)] = { found: f(c?.asFoundError), left: f(c?.asLeftError) };
    }
  }
  const measured = kind === 'calibration' && i.pendingVisit ? toLocal(i.pendingVisit.measuredAt, d.timeZone) : localNow(d.timeZone);
  return {
    kind, checkCode: kind === 'check' ? (i.checks[0]?.code ?? '') : '', measured: localForField(measured),
    certificateRef: kind === 'calibration' ? (visit?.certificateRef ?? '') : '', values, outcome: 'pass',
  };
}

/* ------------------------------------------------------------------ the saved result */

function SavedImpact({ eventId }: { eventId: string }) {
  const { labId } = useLab();
  const { navigate } = useRouter();
  const [view, setView] = useState<ImpactView | null>(null);
  const [error, setError] = useState<AppErrorShape | null>(null);
  const [recomputing, setRecomputing] = useState(false);

  const load = useCallback(async () => {
    await ready;
    const r = await call<ImpactView>('impact.get', { labId, eventId });
    if (r.ok) { setView(r.data); setError(null); } else setError(r.error);
  }, [labId, eventId]);
  useEffect(() => { void load(); }, [load]);

  if (error && !view) {
    return (
      <section className="bt-empty">
        <h1 className="bt-title">This result could not be opened</h1>
        <Notice tone="caution" title={error.message} action={<Button onClick={() => void load()}>Try again</Button>} />
      </section>
    );
  }
  if (!view) return <ImpactSkeleton />;

  const tz = view.timeZone ?? 'UTC';
  const scene: Scene = {
    tz, instrument: view.instrument, evidence: view.evidence, bookings: view.bookings, methods: view.methods, people: view.people, projects: view.projects,
  };
  const a = view.assessment;
  const e = view.event as EvidenceEvent & { certificateRef?: string; recordedAt?: string };
  const chain = chainOf(a);

  const recompute = async () => {
    setRecomputing(true);
    const r = await call<ImpactView>('impact.recompute', { labId, eventId });
    setRecomputing(false);
    if (r.ok) setView(r.data); else setError(r.error);
  };
  const open = async (): Promise<{ ok: true } | { ok: false; message: string }> => {
    if (!a) return { ok: false, message: 'There is no assessment to open a deviation from.' };
    const r = await call<{ deviation: { id: string } }>('deviation.open', { labId, triggerEventId: e.id, assessmentId: a.id });
    if (!r.ok) return { ok: false, message: r.error.message };
    navigate(`/deviation/${encodeURIComponent(r.data.deviation.id)}`);
    return { ok: true };
  };

  return (
    <ImpactLayout
      scene={scene}
      trigger={e}
      assessment={a}
      passing={!a}
      title={titleFor(scene, e, a, !a, null)}
      facts={[
        { k: 'Instrument', v: view.instrument.model || view.instrument.name },
        ...(e.certificateRef ? [{ k: 'Certificate', v: e.certificateRef }] : []),
        { k: 'Measured', v: dayTime(toLocal(e.measuredAt, tz)) },
        ...(e.recordedAt ? [{ k: 'Recorded', v: dayTime(toLocal(e.recordedAt, tz)) }] : []),
      ]}
      fields={<CertificateRecord params={scene.instrument.parameters} results={e.results} />}
      banner={(view.stale || error) ? (
        <>
          {view.stale ? (
            <Notice tone="caution" title="This assessment is out of date" action={<Button pending={recomputing} pendingLabel="Recomputing" onClick={recompute}>Recompute</Button>}>
              A booking, method or check on {view.instrument.id} changed after it was made. Recompute to see the runs as they stand now{view.deviation ? `; new affected runs are added to ${view.deviation.number}` : ''}.
            </Notice>
          ) : null}
          {error ? <Notice tone="caution" title={error.message} /> : null}
        </>
      ) : null}
      panel={a ? (
        <OpenDeviationPanel
          scene={scene}
          assessment={a}
          instrumentId={view.instrument.id}
          onOpen={open}
          existing={view.deviation}
          onShowExisting={(id) => navigate(`/deviation/${encodeURIComponent(id)}`)}
        />
      ) : null}
      chain={chain ? <ChainSection scene={scene} chain={chain} foundAt={e.measuredAt} /> : null}
    />
  );
}

/* ------------------------------------------------------------------ the shared composition */

function titleFor(scene: Scene, trigger: EvidenceEvent | null, a: ImpactAssessment | null, passing: boolean, draft: Draft | null) {
  const kind = trigger?.kind ?? draft?.kind;
  const what = kind === 'check'
    ? evidenceTitle({ kind: 'check', checkCode: trigger?.checkCode ?? draft?.checkCode }, scene.instrument.checks).toLowerCase()
    : 'calibration';
  const when = trigger ? ` of ${day(toLocal(trigger.measuredAt, scene.tz))}` : '';
  if (a && a.failures.length) {
    const parts = a.failures.map((f) => {
      const p = scene.instrument.parameters.find((x) => x.key === f.parameterKey)!;
      const pts = f.failingPoints.map((w) => `${w.error !== null ? signed(w.error, p.unit, decimalsFor(p)) : 'a failure'} at ${pointLabel(p, w.point)}`).join(' and ');
      return `${shortName(p)} read ${pts}`;
    });
    const s = parts.join(' · ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  if (passing) return `${scene.instrument.id} passed this ${what}`;
  return `Record the ${what}${when}`;
}

interface LayoutProps {
  scene: Scene;
  trigger: EvidenceEvent | null;
  assessment: ImpactAssessment | null;
  passing: boolean;
  title: string;
  facts: { k: string; v: string }[];
  fields: ReactNode;
  banner?: ReactNode;
  panel: ReactNode;
  chain?: ReactNode;
  draft?: boolean;
}

const DAY = 86400000;
const tl = (s: string) => Date.parse(`${s}:00Z`);
const asLocal = (ms: number) => new Date(ms).toISOString().slice(0, 16);

function ImpactLayout({ scene, trigger, assessment, passing, title, facts, fields, banner, panel, chain, draft }: LayoutProps) {
  const [focusRun, setFocusRun] = useState<string | null>(null);
  const [span, setSpan] = useState<'window' | 'all'>('window');
  const traced = useMemo(() => pickTraced(scene, assessment, trigger), [scene, assessment, trigger]);
  const tv = useMemo(() => traceView(scene, traced.key, traced.point, trigger, assessment), [scene, traced, trigger, assessment]);
  const nowLocal = localNow(scene.tz);
  const p = tv.param;

  const openWins = (tv.windows ?? []).filter((w) => w.failed);
  const earliest = openWins.length ? Math.min(...openWins.map((w) => tl(w.from.at))) : Infinity;
  const x1 = Math.max(tl(nowLocal), trigger ? tl(toLocal(trigger.measuredAt, scene.tz)) : 0) + 1.5 * DAY;
  let x0 = tl(nowLocal) - 28 * DAY;
  if (tv.lastGood && tv.failing) {
    const a = tl(tv.lastGood.at);
    x0 = a - Math.max(14 * DAY, tl(tv.failing.at) - a);
  }
  const longer = Number.isFinite(earliest) && earliest < x0;
  if (span === 'all' && longer) x0 = earliest - 6 * DAY;

  const chain0 = chainOf(assessment);
  const chainInfo = chain0 ? chainLevels(scene, chain0) : null;
  const affected = assessment?.summary.affected ?? 0;
  const examined = assessment?.runs.length ?? 0;
  const figure = chainInfo ? chainInfo.affected : affected;
  const count=chainInfo?.examined ?? examined;
  const inspect=focusRun?tv.items.find(item=>item.run.id===focusRun):null;
  const [proof,showProof]=useState(false);
  const jump=()=>document.querySelector('.bt-impact__cols')?.scrollIntoView({block:'start'});

  return (
    <div className="bt-impact bt-impact-route">
      <nav className="bt-crumbs bt-label" aria-label="Breadcrumb">
        <Link to="/board" className="bt-crumbs__a">Instruments</Link>
        <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
        <Link to={`/instrument/${encodeURIComponent(scene.instrument.id)}`} className="bt-crumbs__a">{scene.instrument.id}</Link>
        <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
        <span>{draft ? 'New result' : 'Result and impact'}</span>
      </nav>

      {banner ? <div className="bt-impact__banner">{banner}</div> : null}

      <header className="af-finding">
        <div><h1 className="bt-title">{title}</h1>
          <div className="af-spec"><strong>{scene.instrument.id}</strong>{facts.map(f=><span key={f.k}>{f.v}</span>)}</div>
        </div>
        <div className="af-tally" aria-live="polite">
          <strong key={figure} className={figure?'bt-signal-text':''}>{figure}</strong>
          <div><b>{figure===1?'run needs review':'runs need review'}</b>
          <div className="bt-label">{assessment?`${count} examined, ${count-figure} cleared`:passing?'Within the recorded limit':'Awaiting readings'}</div></div>
        </div>
        {panel && <Button variant="primary" size="l" onClick={jump}>{draft?'Review & save':'Review next steps'}</Button>}
      </header>
      <section className="bt-impact__stage af-console" aria-label={`Evidence trace of ${scene.instrument.id}`}>
        <div className="bt-impact__fields">
          <div className="af-formtitle"><Icon name="page" size={18}/><h2 className="bt-heading">{draft?'Certificate readings':'Recorded values'}</h2></div>
          {fields}
        </div>
        {chain ? <div className="af-related bt-on-field">
          <div className="af-scopehead"><h2 className="bt-heading">Reference chain</h2><span>{chainInfo?.levels.length} levels</span></div>
          {chain0?.levels.map((level,i)=><div key={i} className="af-branch" style={{marginLeft:Math.min(3,level.depth)*16}}>
            <span>{level.instrumentId}</span><span>{level.status.replaceAll('_',' ')}</span>
            <b>{level.assessment? `${level.assessment.summary.affected} / ${level.assessment.runs.length}`:'No window'}</b>
          </div>)}
          <p className="bt-label">Affected runs / examined runs. Follow each check below.</p>
        </div> : <div className="af-scope bt-on-field">
        <div className="af-scopehead">
          <h2 className="bt-heading">{tv.failing?'Review window':'Evidence trace'}</h2>
          <div className="bt-legend" aria-label="Legend">
            <LegendItem kind="check">{`${pointLabel(p,traced.point)} check`}</LegendItem>
            {tv.failing && <LegendItem kind="affected">Affected</LegendItem>}
            {tv.failing && <LegendItem kind="cleared">Cleared</LegendItem>}
          </div>
          {longer ? (
            <Segmented
              label="Time shown"
              value={span}
              onChange={(v) => setSpan(v as 'window' | 'all')}
              options={[{ value: 'window', label: 'Recent weeks' }, { value: 'all', label: `Since ${day(asLocal(earliest))}` }]}
            />
          ) : null}
        </div>
        <EvidenceTrace
          key={`${traced.key}${traced.point}${tv.failing ? 'f' : 'p'}`}
          parameter={tv.parameter}
          evidence={tv.evidence}
          items={tv.items}
          failing={tv.failing}
          lastGood={tv.lastGood}
          range={[asLocal(x0), asLocal(x1)]}
          now={nowLocal}
          height={258}
          focusRun={focusRun}
          onFocusRun={setFocusRun}
          drawIn
          windows={tv.windows}
          label={`${scene.instrument.id} evidence trace for ${tv.parameter.label}. ${tv.failing ? `${affected} of ${examined} runs in the window are affected.` : 'No window is open.'}`}
        />
        <div className="af-scopefoot" aria-live="polite">{inspect?<><strong>{inspect.run.id}</strong> {inspect.reason}</>:tv.failing?'Each bar shows a run’s method tolerance. An orange dot falls outside it.':'A passing check only covers the points it measured.'}</div>
        </div>}
      </section>
      <div className="af-rail-actions">
        {assessment && trigger && !chain && <button aria-expanded={proof} onClick={()=>showProof(!proof)}><Icon name="chevron" size={14}/>{proof?'Hide evidence':'Why this window?'}</button>}
        <button onClick={jump}>Run ledger ({count})</button>
        <span className="bt-label">{draft?'Preview only. ':''}QA reviews the results before release.</span>
      </div>
      {assessment && trigger && !chain && proof ? <WindowsNote scene={scene} assessment={assessment} trigger={trigger} /> : null}
      {chain}

      <div className="bt-impact__cols">
        <div className="bt-impact__runs">
          {chain0 ? <div className="af-chain-runs"><h2 className="bt-heading">Run review by instrument</h2>
            {chain0.levels.filter(l=>l.assessment?.runs.length).map(l=><details key={l.instrumentId} open={!!l.assessment?.summary.affected}><summary className="bt-strong">{l.instrumentId} · {l.assessment?.summary.affected} affected of {l.assessment?.runs.length}</summary><p className="bt-body">{l.note}</p>
            {l.assessment?.runs.map(r=><div className="af-linked" key={r.bookingId}><span className="bt-strong">{r.bookingId}</span><span>{scene.people.find(p=>p.id===r.ownerId)?.name ?? r.ownerId} · {r.projectKey}</span><span>{r.methodId} · {r.samples.join(', ')}</span><span className={r.verdict==='affected'?'bt-signal-text':''}>{r.verdict}</span></div>)}</details>)}
          </div> : assessment && trigger ? (
            <RunLedger scene={scene} assessment={assessment} trigger={trigger} paramKey={traced.key} focusRun={focusRun} onFocusRun={setFocusRun} />
          ) : (
            <div className="bt-impact__waiting">
              <p className="bt-heading">{passing ? 'No run is in question' : 'Runs appear here as you type'}</p>
              <p className="bt-body bt-quiet">
                {passing
                  ? `The tested points are within the recorded limits for ${scene.instrument.id}. Review the certificate before relying on it.`
                  : 'A value outside the limit opens a window back to the last evidence that proved its point. Every run in it is checked against its own method’s tolerance.'}
              </p>
            </div>
          )}
        </div>
        {panel}
      </div>
    </div>
  );
}

function ImpactSkeleton() {
  return (
    <div className="bt-shell__loading" aria-busy="true" aria-label="Loading">
      <Skeleton w="30%" h={22} />
      <Skeleton w="55%" h={34} />
      <Skeleton h={420} />
      <Skeleton h={220} />
    </div>
  );
}
