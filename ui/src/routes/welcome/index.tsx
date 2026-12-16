import '../../features/evidence/evidence.css';
import { useState, useMemo } from 'react';
import { Button } from '../../kit/components/controls';
import { Notice } from '../../kit/components/display';
import { EvidenceTrace } from '../../kit/object/EvidenceTrace';
import { buildSampleLab } from '../../../../src/sample/generate';
import { assessImpact, type EvidenceEvent } from '@domain/impact';
import { traceView } from '../../features/evidence/view';
import { certificateFromNote } from '../../features/evidence/model';
import { toLocal } from '../../features/evidence/time';
import { call } from '../../app/api';
import { useRouter } from '../../app/router';
import { useLab } from '../../app/lab';

// Build the same dated synthetic records the server will install on first use.
// This preview neither reads lab data nor writes to a connected product.
function previewData(){
  const at=new Date();
  const lab=buildSampleLab(at,'chain');
  const id=lab.guide.hplc3.instrumentId;
  const scene={
    instrument:lab.instruments.find(i=>i.id===id)!,
    evidence:lab.evidence.filter(e=>e.instrumentId===id),
    bookings:lab.bookings.filter(b=>b.instrumentId===id),
    people:lab.people, projects:lab.projects, methods:lab.methods, tz:lab.lab.timeZone
  };
  const visit=scene.evidence.find(e=>e.id===lab.guide.hplc3.pendingEventId)!;
  const results=certificateFromNote(visit.note)!;
  const local=(offset:number)=>toLocal(new Date(at.getTime()+offset*86400000).toISOString(),scene.tz);
  return {scene, visit, results, local, assessedAt:at.toISOString()};
}

export default function Welcome(){
  const {navigate}=useRouter();
  const {setLabId, info}=useLab();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [errorC,setErrorC]=useState(1.4);
  const {scene, visit, results, local, assessedAt}=useMemo(previewData,[]);
  const key='column_oven_temp';
  const trigger:EvidenceEvent={...visit,outcome:'fail',covers:[{parameterKey:key,points:[25,40,60]}],
    results:results.filter(r=>r.parameterKey===key).map(r=>r.point===40?{...r,asFoundError:errorC}:r)};
  const assessment=assessImpact({...scene,trigger,assessedAt});
  const {items,parameter,evidence,failing,lastGood}=traceView(scene,key,40,trigger,assessment);
  const affected=assessment.summary.affected;
  const total=assessment.runs.length;
  async function review(id:string){
    if (busy) return;
    setError(''); setBusy(id);
    const load=await call('lab.loadSample',{labId:'sample'});
    if(!load.ok){setBusy('');setError(load.error.message);return;}
    const detail=await call<{instrument:{pendingVisit:unknown}}>('instrument.get',{labId:'sample',id});
    setLabId('sample');
    navigate(detail.ok && detail.data.instrument.pendingVisit ? `/impact/new?instrument=${id}&oven=${errorC}` : `/instrument/${id}`);
  }
  return <div className="af-welcome">
    <header className="af-intro">
      <h1>A calibration failed.<br/>Which runs need review?</h1>
      <p>Asfound traces each failed point back to its last passing check. It compares every run in that window with its method’s tolerance and brings follow-up work into Jira.</p>
    </header>
    <section className="af-case">
      <figure className="af-scope bt-on-field">
        <div className="af-scopehead">
          <div><span className="bt-tag">HPLC-3</span><span>Column oven at 40 °C</span></div>
          <span className="bt-label">Sample certificate</span>
        </div>
        <EvidenceTrace parameter={parameter} evidence={evidence} items={items} failing={failing} lastGood={lastGood} range={[local(-24),local(3.5)]} now={local(0)} height={302} quietNotes label={`Oven error +${errorC} °C. ${affected} runs outside method tolerance.`}/>
        <figcaption className="af-scopefoot">Each bracket spans a method’s tolerance. An orange dot falls outside it.</figcaption>
      </figure>
      <div className="af-selector">
        <h2 className="bt-heading">Change the oven error</h2>
        <div className="af-preset" role="group" aria-label="Sample reading before adjustment">
          {[1.4,2.2].map(v=><button type="button" key={v} aria-pressed={errorC===v} onClick={()=>setErrorC(v)}>+{v.toFixed(1)} °C</button>)}
        </div>
        <div className="af-reading-total" aria-live="polite"><b>{affected}</b><span>of {total} runs<br/>need review</span></div>
        <div className="af-samples" aria-hidden="true">{items.filter(item=>item.verdict!=='outside').map(item=><i key={item.run.id} className={item.verdict}/>)}</div>
        <p className="bt-body">The remaining {total-affected} pass the screening rules. Inspect the evidence before making a QA decision.</p>
        <Button size="l" variant="primary" pending={busy==='HPLC-3'} pendingLabel="Opening sample lab" disabled={!!busy} onClick={()=>void review('HPLC-3')}>{info?.sampleLoaded?'Open sample HPLC-3':'Try the sample certificate'}</Button>
        <span className="bt-label">Separate sample records. No Jira issues created on entry.</span>
      </div>
    </section>
    {error && <Notice tone="signal" title="Could not open the sample">{error}</Notice>}
    <div className="af-entry"><div><h2 className="bt-heading">Follow a failed reference weight</h2><p className="bt-body bt-quiet">See how a 10 g weight can put a balance and three pipettes in question.</p></div>
      <Button pending={busy==='W-010'} pendingLabel="Opening sample lab" disabled={!!busy} onClick={()=>void review('W-010')}>Trace W-010</Button>
    </div>
    <div className="af-entry"><div><h2 className="bt-heading">Work with your own lab</h2><p className="bt-body bt-quiet">Import instruments and runs, then choose where to create follow-up work.</p></div>
      <Button icon="upload" onClick={()=>{setLabId('main');navigate('/import')}}>Import records</Button>
      <Button variant="quiet" onClick={()=>navigate('/settings')}>Set up integrations</Button>
    </div>
  </div>;
}
