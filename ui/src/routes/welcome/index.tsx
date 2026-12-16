import '../../features/evidence/evidence.css';
import { useState, useMemo, type PointerEvent } from 'react';
import { Icon } from '../../kit/components/Icon';
import { Button } from '../../kit/components/controls';
import { Notice } from '../../kit/components/display';
import { RunScale } from '../../features/evidence/RunScale';
import { buildSampleLab } from '../../../../src/sample/generate';
import { assessImpact, type EvidenceEvent } from '@domain/impact';
import { traceView } from '../../features/evidence/view';
import { certificateFromNote } from '../../features/evidence/model';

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
  return {scene, visit, results, assessedAt:at.toISOString()};
}

export default function Welcome(){
  const {navigate}=useRouter();
  const {setLabId}=useLab();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [errorC,setErrorC]=useState(1.4);
  const {scene, visit, results, assessedAt}=useMemo(previewData,[]);
  const key='column_oven_temp';
  const compare=(reading:number)=>{
    const trigger:EvidenceEvent={...visit,outcome:'fail',covers:[{parameterKey:key,points:[25,40,60]}],
    results:results.filter(r=>r.parameterKey===key).map(r=>r.point===40?{...r,asFoundError:reading}:r)};
  const assessment=assessImpact({...scene,trigger,assessedAt});
    return traceView(scene,key,40,trigger,assessment).items;
  };
  const baseline=useMemo(()=>compare(1.4),[scene]);
  const items=errorC===1.4?baseline:compare(errorC);


  // The face supports a straight drag and the arrow keys. The outer ticks also
  // take a direct turn, with end stops across the gap at the foot of the dial.
  const turn=(event:PointerEvent<SVGCircleElement>)=>{
    if(busy)return;
    const ring=event.currentTarget;
    if(event.type==='pointerdown'){
      ring.setPointerCapture(event.pointerId);
      ring.closest('.af-oven-dial')?.querySelector('input')?.focus({preventScroll:true});
    }
    if(!ring.hasPointerCapture(event.pointerId))return;
    const rect=ring.ownerSVGElement!.getBoundingClientRect();
    const x=event.clientX-rect.left-rect.width/2;
    const y=event.clientY-rect.top-rect.height/2;
    const angle=Math.atan2(x,-y)*180/Math.PI;
    if(Math.abs(angle)>152 || Math.hypot(x,y)<rect.width*.16)return;
    setErrorC((18+Math.max(-7,Math.min(7,Math.round(angle/20))))/10);
  };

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
      <h1>Which runs need review?</h1>
      <span><Icon name="method" size={17}/> Sample calibration</span>
    </header>
    <section className="af-case">
      <div className="af-preset">
        <div className="af-test"><strong>HPLC-3</strong><span>Oven error at 40 °C</span></div>
        <div className="af-set">
          <div className="af-oven-dial">
            <svg viewBox="0 0 220 220" aria-hidden="true">
              {Array.from({length:57},(_,i)=><path key={i} transform={`rotate(${i*5-140} 110 110)`}
                d={i%4===0?'M110 6v13':'M110 12v7'} strokeWidth={i%4===0?2:1}
                stroke={i/4<=Math.round(errorC*10)-11?'var(--bt-signal)':'currentColor'}/>)}
            </svg>
            <div className="af-knob" aria-hidden="true">
              <span className="af-pointer" style={{transform:`rotate(${Math.round((errorC-1.8)*200)}deg)`}}/>
              <output>+{errorC.toFixed(1)} <small>°C</small></output>
            </div>
            <input type="range" aria-label="Oven error at 40 °C" aria-valuetext={`+${errorC.toFixed(1)} °C`} min={1.1} max={2.5} step={0.1} value={errorC} onChange={e=>setErrorC(+e.target.value)} disabled={!!busy}/>
            <svg viewBox="0 0 220 220" aria-hidden="true" className="af-grip">
              <circle cx="110" cy="110" r="91" fill="none" stroke="transparent" strokeWidth="36"
                onPointerDown={turn} onPointerMove={turn}/>
            </svg>
            <span className="af-turn" aria-hidden="true">↔ Drag to adjust</span>
          </div>
          {[1.4,2.2].map(v=><button key={v} aria-pressed={errorC===v} disabled={!!busy} onClick={()=>setErrorC(v)}>+{v.toFixed(1)} °C</button>)}
        </div>
        <Button size="l" variant="primary" pending={busy==='HPLC-3'} pendingLabel="Opening sample" disabled={!!busy} onClick={()=>void review('HPLC-3')}>Review sample runs <span aria-hidden="true">→</span></Button>
      </div>
      <RunScale items={items} unit="°C" floor={2.5} baseline={baseline} reference="+1.4 °C"/>
    </section>
    {error && <Notice tone="signal" title="Could not open the sample">{error}</Notice>}
    <div className="af-other-cases">
      <Button variant="quiet" icon="bench" pending={busy==='W-010'} pendingLabel="Opening sample" disabled={!!busy} onClick={()=>void review('W-010')}>Trace a failed weight</Button>
      <Button variant="quiet" icon="upload" onClick={()=>{setLabId('main');navigate('/import')}}>Import lab records</Button>
    </div>
  </div>;
}
