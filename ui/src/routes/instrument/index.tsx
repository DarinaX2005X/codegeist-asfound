import { useState,useEffect } from 'react';
import { Button, Select } from '../../kit/components/controls';
import { Notice,Skeleton } from '../../kit/components/display';
import { Dialog } from '../../kit/components/overlay';
import { EvidenceTrace } from '../../kit/object/EvidenceTrace';
import { dayTime,fromMs } from '../../kit/object/time';
import { call } from '../../app/api';
import { Link,useRouter } from '../../app/router';
import { useLab } from '../../app/lab';
import type { ScreenProps } from '../../app/App';
import type { InstrumentDetail } from '../../features/evidence/model';
import { evidenceTitle, traceView,pickTraced,type Scene } from '../../features/evidence/view';
import { localNow,toLocal } from '../../features/evidence/time';
import { pointLabel } from '../../features/evidence/reasons';
import '../../features/evidence/evidence.css';
import './instrument.css';

export default function Instrument({params:{id},query}:ScreenProps){
 const {labId}=useLab(),{navigate}=useRouter();
 const [data,setData]=useState<InstrumentDetail>();
 const [error,setError]=useState('');
 const [again,retry]=useState(0);
 const to=`/impact/new?instrument=${encodeURIComponent(id)}`;
 useEffect(()=>{
   if(query.get('record')){navigate(to,{replace:true});return;}
   let active=true; setError('');
   call<InstrumentDetail>('instrument.get',{labId,id}).then(r=>{if(active){if(r.ok)setData(r.data);else setError(r.error.message)}});
   return ()=>{active=false};
 },[id,labId,again]);
 if(error)return <Notice title={error} action={<Button onClick={()=>retry(again+1)}>Retry</Button>}><Link to="/board">Instruments</Link></Notice>;
 if(!data)return <Skeleton h={320}/>;
 return <RecordView data={data} to={to}/>;
}

function RecordView({data,to}:{data:InstrumentDetail;to:string}){
 const {instrument:i,evidence,people,bookings,methods,projects,timeZone:tz}=data;
 const {navigate}=useRouter(),{labId}=useLab();
 const scene:Scene={instrument:i,people,evidence,bookings,methods:methods??[],projects:projects??[],tz};
 const [choice,pick]=useState('');
 const [more,expand]=useState(false);
 const [confirm,setConfirm]=useState(false);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [url,setUrl]=useState('');
 const choices=i.parameters.flatMap(p=>(p.points.length?p.points:[0]).map(pt=>({value:JSON.stringify([p.key,pt]),key:p.key,point:pt,label:p.label+(p.points.length?' · '+pointLabel(p,pt):'')})));
 const lastFailure=evidence.find(e=>e.outcome==='fail');
 const failedPoint=lastFailure?.results.find(r=>typeof r.asFoundError==='number' && Math.abs(r.asFoundError)>(i.parameters.find(p=>p.key===r.parameterKey)?.acceptanceLimit??Infinity));
 const relevant=failedPoint
    ?choices.find(c=>c.key===failedPoint.parameterKey && c.point===(failedPoint.point??0))
    :choices.find(c=>c.key==='column_oven_temp' && c.point===40);
 const view=choices.find(c=>c.value===choice)??relevant??pickTraced(scene,null,null);
 const tv=choices.length?traceView(scene,view.key,view.point,null,null):null;
 const now=localNow(tz);
 const audit=async()=>{
   setBusy(true);setMessage('');
   const r=await call<{url:string;title:string}>('audit.publish',{labId,instrumentId:i.id});
   setBusy(false);setConfirm(false);
   if(r.ok){setUrl(r.data.url);setMessage('Confluence page verified · '+r.data.title);}
   else setMessage(r.error.message);
 };
 return <section className="af-record">
    <nav className="bt-crumbs bt-label"><Link to="/board">Instruments</Link> / {i.id}</nav>
    <header className="af-entry"><div>
      <p className="bt-tag">{i.id} · {i.health.replaceAll('_',' ')}</p>
      <h1 className="bt-title">{i.model || i.name}</h1>
      <p className="bt-body bt-quiet">{[i.location,i.serial,`Calibration due ${i.calibrationDue}`,i.maintenance?.due?'Service due '+i.maintenance.due:''].filter(Boolean).join(' · ')}</p>
    </div>
    {i.parameters.length>0&&<Button variant="primary" onClick={()=>navigate(to)}>Record calibration result</Button>}
    {!!i.checks.length&&<Button onClick={()=>navigate(to+'&kind=check')}>Record a check</Button>}
    <Button icon="calendar" onClick={()=>navigate('/calendar?instrument='+encodeURIComponent(i.id))}>Bookings</Button></header>
    {i.lockReason&&<Notice title="Bookings unavailable" tone="caution">{i.lockReason}</Notice>}
    {data.deviations.map(d=><div className="af-entry" key={d.id}><div><p className="bt-strong">{d.number} · {d.status}</p>{d.decided} of {d.affected} affected runs decided</div><Button onClick={()=>navigate('/deviation/'+encodeURIComponent(d.id))}>Review {d.number}</Button></div>)}
    {tv&&<section className="af-scope bt-on-field af-instrument-trace">
      <div className="af-meter"><div><h2 className="bt-heading">Evidence over the last 30 days</h2><p className="bt-label">Lab time · {tz}</p></div>
      <div className="af-pickpoint"><Select label="Measurement point" options={choices} value={JSON.stringify([view.key,view.point])} onChange={pick}/></div></div>
      <EvidenceTrace parameter={tv.parameter} evidence={tv.evidence} items={tv.items} range={[fromMs(Date.parse(now+'Z')-30*86400e3),fromMs(Date.parse(now+'Z')+86400e3)]} now={now} height={240} label={i.name+' evidence'}/>
    </section>}
    <section className="bt-stage">
      <div className="af-meter"><h2 className="bt-heading">Calibration and checks</h2>
        <Button icon="page" onClick={()=>setConfirm(true)}>Publish audit record</Button></div>
      {message&&<Notice title={message}>{url&&!import.meta.env.DEV&&<Button onClick={async()=>{const {router}=await import('@forge/bridge'); await router.open(url)}}>Open Confluence</Button>}</Notice>}
      {!evidence.length&&<p>Record a calibration to start the history.</p>}
      {evidence.slice(0,more?undefined:12).map(e=>{
        const pending=e.id===i.pendingVisit?.evidenceId;
        return <div className="af-reading" key={e.id}>
          <time className="bt-label">{dayTime(toLocal(e.measuredAt,tz))} · {toLocal(e.measuredAt,tz).slice(0,4)}</time>
          <div><p className="bt-strong">{evidenceTitle(e,i.checks)}</p>
          <p className="bt-label">{e.certificateRef||e.id} {e.usedReferenceIds?.length?' · Reference '+e.usedReferenceIds.join(', '):''}</p></div>
          <span className={e.outcome==='fail'?'bt-signal-text':''}>{pending?'Certificate ready':e.outcome==='fail'?'Failed':'Passed'}</span>
          {pending?<Button onClick={()=>navigate(to)}>Review readings</Button>:<Button variant="quiet" onClick={()=>navigate('/impact/'+encodeURIComponent(e.id))}>{e.outcome==='fail'?'See impact':'See result'}</Button>}
        </div>
      })}
      {evidence.length>12&&<Button variant="quiet" onClick={()=>expand(!more)}>{more?'Show fewer':`Show all ${evidence.length} records`}</Button>}
    </section>
    {confirm&&<Dialog title={'Publish '+i.id+' to Confluence?'} onClose={()=>{if(!busy)setConfirm(false)}} footer={<><Button disabled={busy} onClick={()=>setConfirm(false)}>Cancel</Button><Button pending={busy} pendingLabel="Publishing" variant="primary" onClick={audit}>Publish record</Button></>}>
      Publish instrument history, run owners, sample identifiers and decisions to the configured space. People with access to that space can read the record. This refreshes the existing audit page when records change. {labId==='sample'?'Publishing sample data writes a real page on a connected site.':''}
    </Dialog>}
 </section>
}
