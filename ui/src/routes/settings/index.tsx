import { useEffect, useState } from 'react';
import type { Artifact, Lab, LabSettings } from '@domain/types';
import { Button, Checkbox, Field } from '../../kit/components/controls';
import { Notice, Skeleton } from '../../kit/components/display';
import { Icon } from '../../kit/components/Icon';
import { Dialog } from '../../kit/components/overlay';
import { call } from '../../app/api';
import { useLab } from '../../app/lab';
import { useRouter } from '../../app/router';
import './settings.css';

interface Step { id:string; label:string; status:string; message?:string; key?:string; name?:string }
interface Setup { status:string; steps:Step[] }
interface Site { lab:Lab; sampleLoaded:boolean; settings:LabSettings; setup:Setup }
interface Option { id:string; key?:string; name:string; usable:boolean; reason?:string }
type Group = 'projects' | 'issueTypes' | 'serviceDesks' | 'requestTypes' | 'spaces';
type Options = Record<Group,Option[]> & { suggested:Partial<LabSettings>; problems:Partial<Record<Group,string>> };
type Choice = 'jiraProjectId' | 'issueTypeId' | 'serviceDeskId' | 'requestTypeId' | 'confluenceSpaceId';
const running = (s?:Setup) => s?.status === 'running' || s?.status === 'queued';
const labId = 'main';

export default function Settings() {
  const { labId:active, setLabId, refresh } = useLab();
  const { navigate } = useRouter();
  const [site,setSite] = useState<Site>();
  const [error,setError] = useState('');
  const [load,setLoad] = useState(0);
  const [busy,setBusy] = useState('');
  const [reset,setReset] = useState(false);
  const [left,setLeft] = useState<Artifact[]>();
  const [setup,setSetup] = useState<Setup>();
  const [saved,setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    call<Site>('lab.get',{ labId }).then(r => {
      if (!live) return;
      if (!r.ok) setError(r.error.message);
      else { setSite(r.data); setSetup(r.data.setup); }
    });
    return () => { live = false; };
  }, [load]);

  useEffect(() => {
    if (!running(setup)) return;
    let live = true;
    const timer = setTimeout(async () => {
      const r = await call<{ setup:Setup }>('lab.setupStatus',{ labId });
      if (!live) return;
      if (!r.ok) { setError(r.error.message); return; }
      setSetup(r.data.setup);
      if (!running(r.data.setup)) { setLoad(n=>n+1); void refresh(); }
    }, 2200);
    return () => { live = false; clearTimeout(timer); };
  }, [setup,refresh]);

  async function action(key:'setup'|'loadSample'|'resetSample') {
    setError(''); setBusy(key); setSaved(false); setReset(false);
    const r = await call<{ setup:Setup; artifactsLeftOnSite:Artifact[] }>('lab.' + key,{ labId });
    setBusy('');
    if (!r.ok) { setError(r.error.message); return; }
    if (key === 'setup') { setSetup(r.data.setup); if (!running(r.data.setup)) setLoad(n=>n+1); }
    else if (key === 'loadSample') { setLabId('sample'); navigate('/board'); }
    else {
      setLeft(r.data.artifactsLeftOnSite);
      setSite(s=>s && ({ ...s, sampleLoaded:false }));
      if (active === 'main') void refresh();
    }
  }
  const pending = !!busy || running(setup);
  const complete = !!(site?.settings.jiraProjectId && site.settings.issueTypeId && site.settings.serviceDeskId && site.settings.requestTypeId && site.settings.confluenceSpaceId);
  const openBoard = (id:'main'|'sample') => { setLabId(id); navigate('/board'); };
  const finishReset = () => { setLeft(undefined); if (active==='sample') setLabId('main'); };
  return <section className="af-settings">
    <header className="af-settings__headline">
      <div><h1 className="bt-title">Lab settings</h1><p className="bt-quiet">Choose where each record goes when a calibration fails.</p></div>
      <Button icon="upload" disabled={pending} onClick={()=>{setLabId('main');navigate('/import');}}>Import lab records</Button>
    </header>
    {error && <Notice tone="caution" title={error} action={<Button onClick={()=>setLoad(n=>n+1)}>Reload</Button>} />}
    {!site ? !error && <Skeleton h={220} /> :
      <div className="af-settings__columns">
        <div className="af-settings__sheet">
          <section>
            <h2 className="bt-heading">Deviation routing</h2>
            <p className="bt-quiet">{import.meta.env.DEV ? 'This local preview simulates the site destinations for both labs.' : 'Both labs use these destinations. Opening a deviation in the sample lab can create real issues, requests and reports here.'}</p>
            {(!complete || running(setup)) && <>
              <p>Automatic setup creates missing destinations in Jira, Jira Service Management and Confluence. You can also choose existing destinations below.</p>
              <div><Button variant="primary" onClick={()=>void action('setup')} pending={running(setup) || busy === 'setup'} disabled={pending} pendingLabel="Setting up Asfound">
                {setup?.status === 'failed' ? 'Retry site setup' : 'Set up Asfound on this site'}
              </Button></div>
            </>}
            {setup && setup.status !== 'idle' && setup.status !== 'done' && <ul className="af-settings__steps" aria-live="polite">
              {setup.steps.map(s=><li key={s.id}><span>{s.label}</span><strong>{s.key || s.name || s.status}</strong>{s.message && <p className="bt-label">{s.message}</p>}</li>)}
            </ul>}
          </section>
          {!running(setup) && <Destinations key={site.lab.rowVersion+'-'+load} site={site} pending={pending}
            saved={saved} clearSaved={()=>setSaved(false)} reload={()=>setLoad(n=>n+1)}
            onSave={(data)=>{setSite({...site, ...data}); setSaved(true); void refresh();}} />}
        </div>
        <aside className="af-settings__sheet">
          <section>
            <div className="af-lab-id"><Icon name="bench"/> Site lab {active==='main' && <strong>In use</strong>}</div>
            <h2 className="bt-heading">{site.lab.name}</h2>
            <p className="bt-quiet">{site.lab.timeZone}</p>
            <Button disabled={pending} onClick={()=>openBoard('main')}>{active === 'main' ? 'View instruments' : 'Switch to site lab'}</Button>

          </section>
          <section>
            <div className="af-lab-id"><Icon name="method"/> Sample lab {active==='sample' && <strong>In use</strong>}</div>
            <h2 className="bt-heading">Practice cases</h2>
            <p className="bt-quiet">Try a calibration failure on a separate set of instruments and runs shared by this site.</p>
            {site.sampleLoaded ? <>
              <Button disabled={pending} onClick={()=>openBoard('sample')}>{active === 'sample' ? 'View sample instruments' : 'Switch to sample lab'}</Button>
              <Button variant="quiet" disabled={pending} pending={busy==='resetSample'} pendingLabel="Resetting sample lab" onClick={()=>setReset(true)}>Reset sample lab</Button>
            </> : <Button disabled={pending} pending={busy==='loadSample'} pendingLabel="Loading sample lab" onClick={()=>void action('loadSample')}>Load sample lab</Button>}

          </section>
        </aside>
      </div>}
    {left && <Dialog title="Sample lab reset" onClose={finishReset} footer={<Button variant="primary" onClick={finishReset}>Done</Button>}>
      {left.length ? <>These records remain on the site.<ul className="af-settings__kept">{left.map(a=><li key={a.id}>{a.externalKey || a.url || a.kind}</li>)}</ul></> : 'Your site lab is unchanged.'}
    </Dialog>}
    {reset && <Dialog title="Reset sample lab for everyone?" onClose={()=>setReset(false)}
      footer={<><Button onClick={()=>setReset(false)}>Cancel</Button><Button variant="danger" onClick={()=>void action('resetSample')}>Reset sample lab</Button></>}>
      This permanently removes the shared sample instruments, bookings, results and deviations. Your own lab, Jira issues, service requests and Confluence pages stay on the site.
    </Dialog>}
  </section>;
}

function Destinations({ site, pending, onSave, reload, saved, clearSaved }: {
  site:Site; pending:boolean; onSave:(s:Pick<Site,'lab'|'settings'>)=>void; reload:()=>void; saved:boolean; clearSaved:()=>void;
}) {
  const [draft,setDraft] = useState(site.settings);
  const [options,setOptions] = useState<Options>();
  const [name,setName] = useState(site.lab.name);
  const [zone,setZone] = useState(site.lab.timeZone);
  const [lead,setLead] = useState(String(site.settings.reminderLeadDays));
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const [loading,setLoading] = useState(false);
  const [retry,setRetry] = useState(0);
  const projectId = draft.jiraProjectId, serviceDeskId = draft.serviceDeskId;
  useEffect(()=>{
    let live = true;
    setLoading(true);
    call<Options>('settings.options',{ labId, projectId:projectId || '', serviceDeskId:serviceDeskId || '' }).then(r=>{
      if (!live) return;
      setLoading(false);
      if (!r.ok) { setOptions(undefined); setError(r.error.message); }
      else setOptions(r.data);
    });
    return ()=>{live = false;};
  },[projectId,serviceDeskId,retry]);

  function select(label:string, field:Choice, group:Group, depends=true) {
    const list = options?.[group] || [];
    const selected = draft[field] || '';
    const suggestion = options?.suggested[field];
    const unusable = list.filter(o=>!o.usable);
    return <div className="bt-field">
      <label className="bt-field__label" htmlFor={field}>{label}</label>
      <div className="af-choice"><select id={field} className="bt-field__box" disabled={loading || !depends || !options || !!options.problems[group]} value={selected}
        onChange={e=>{
          const value = e.target.value;
          setDraft({ ...draft, [field]:value,
            ...(field === 'jiraProjectId' ? { issueTypeId:'', jiraProjectKey:'' } : {}),
            ...(field === 'serviceDeskId' ? { requestTypeId:'', serviceDeskProjectKey:'' } : {}),
            ...(field === 'confluenceSpaceId' ? { confluenceSpaceKey:'', auditParentPageId:'' } : {}) });
          setError('');
        }}>
        <option value="">{loading ? 'Loading…' : depends && !list.length ? 'None available' : 'None selected'}</option>
        {!!selected && !list.some(o=>o.id===selected) && <option value={selected}>{selected} (saved)</option>}
        {list.map(o=><option key={o.id} value={o.id} disabled={!o.usable}>{o.key ? o.key + ' / ' : ''}{o.name}{o.id===suggestion?' (suggested)':''}</option>)}
      </select><Icon name="chevron" size={16}/></div>
      {options?.problems[group] && <span className="bt-label">{options.problems[group]}</span>}
      {!!unusable.length && <details className="bt-label"><summary>Unavailable choices ({unusable.length})</summary>
        {unusable.map(o=><p key={o.id}><strong>{o.name}</strong> {o.reason}</p>)}</details>}
    </div>;
  }

  async function save() {
    if (saving || pending) return;
    if (draft.jiraProjectId && !draft.issueTypeId) { setError('Choose an issue type or clear the Jira project.'); return; }
    if (draft.serviceDeskId && !draft.requestTypeId) { setError('Choose a repair request type or clear the service desk.'); return; }
    setSaving(true); setError(''); clearSaved();
    const result = await call<Pick<Site,'lab'|'settings'>>('settings.save',{ labId, expectedVersion:site.lab.rowVersion,
      settings:{...draft, reminderLeadDays:Number(lead)}, name:name.trim(), timeZone:zone.trim() });
    setSaving(false);
    if (!result.ok) setError(result.error.message);
    else onSave(result.data);
  }

  return <form onChange={clearSaved} onSubmit={e=>{e.preventDefault();void save();}}>
    <fieldset disabled={pending || saving}>
      <div className="af-settings__pair">
        <div className="af-route"><Icon name="issue"/><div>Owner issues<span>Jira</span></div></div>
        {select('Jira project','jiraProjectId','projects')}
        {select('Issue type','issueTypeId','issueTypes',!!projectId)}
      </div>
      <div className="af-settings__pair">
        <div className="af-route"><Icon name="wrench"/><div>Repair requests<span>Service Management</span></div></div>
        {select('Service desk','serviceDeskId','serviceDesks')}
        {select('Repair request type','requestTypeId','requestTypes',!!serviceDeskId)}
      </div>
      <div className="af-settings__pair af-settings__report">
        <div className="af-route"><Icon name="page"/><div>Impact reports<span>Confluence</span></div></div>
        {select('Destination space','confluenceSpaceId','spaces')}
      </div>
      {!options?.spaces?.length && !loading && <p className="bt-label">Ask a site admin to install Asfound in Confluence on this site. Then grant page access in the target space and reload the choices.</p>}
      {(!options || Object.keys(options.problems).length>0) && !loading && <div><Button onClick={()=>{setError('');setRetry(n=>n+1);}}>Reload choices</Button></div>}
      <h2 className="bt-heading">Lab and schedule</h2>
      <div className="af-settings__local">
        <Field label="Lab name" value={name} required maxLength={80} onChange={e=>setName(e.target.value)} />
        <Field label="Time zone" value={zone} required onChange={e=>setZone(e.target.value)} placeholder="Europe/London" />
      </div>
      <div className="af-settings__schedule">
        <div className="af-rule">
          <label htmlFor="af-lead">Advance notice for service and calibration</label>
          <input type="range" min="0" max="365" step="1" id="af-lead" value={lead || '0'} onChange={e=>setLead(e.target.value)}/>
          <div aria-hidden><span>Today</span><span>365 days</span></div>
        </div>
        <Field label="Lead time"  unit="days ahead" type="number" required min={0} max={365} step={1} value={lead} onChange={e=>setLead(e.target.value)} />
      </div>
      <Checkbox label="Automatically create a service request or Jira task for upcoming calibration or maintenance" detail="Jira admins only. Uses the lead time above." checked={!!draft.reminderEnabled} onChange={v=>{setDraft({...draft,reminderEnabled:v});clearSaved();}} />
      {error && <Notice tone="caution" title={error} action={<Button onClick={reload}>Reload saved values</Button>} />}
      <div className="af-settings__actions">
        <Button type="submit" variant="primary" pending={saving} pendingLabel="Saving settings" disabled={loading || saving || !name.trim()}>Save settings</Button>
        {saved && <span role="status">Settings saved</span>}
      </div>
    </fieldset>
  </form>;
}
