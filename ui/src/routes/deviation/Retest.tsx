import { createPortal } from 'react-dom';
import { useState } from 'react';
import type { Booking } from '@domain/types';
import { call } from '../../app/api';
import { useRouter } from '../../app/router';
import { Dialog } from '../../kit/components/overlay';
import { Button } from '../../kit/components/controls';
import { Notice } from '../../kit/components/display';
import { labLocal } from '../board/model';
import { dayName, shift, type Choices, type Schedule } from '../calendar/model';
import { retestOffers, type Offer } from '../calendar/retest';
import { getDeviation, personName, unwrapDeviation, type DeviationFull, type RunLine } from './model';

interface Proposal { booking:Booking; options:Offer[]; zone:string; existing?:Booking }

export function Retest({deviation:d,line,tz}:{deviation:DeviationFull;line:RunLine;tz:string}){
  const {navigate}=useRouter();
  const [proposal,setProposal]=useState<Proposal>();
  const [selected,choose]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [booked,setBooked]=useState<Booking>();
  const {run,detail}=line;
  if(!detail || !detail.methodId)return null;
  const note='Retest of '+run.bookingId+' · '+d.number;
  const labId=d.labId;
  const calendar=(asset:string,date:string)=>navigate('/calendar?'+new URLSearchParams({instrument:asset,date:date.slice(0,10),lab:labId}));
  const inspect=async()=>{
    if(busy)return;
    setBusy(true);setError('');choose(0);
    const now=new Date().toISOString();
    const day=labLocal(now,tz).slice(0,10);
    const [past,current,choices]=await Promise.all([
      call<Schedule>('bookings.range',{labId,from:detail.start,to:detail.end,instrumentIds:[detail.instrumentId || d.instrumentId]}),
      call<Schedule>('bookings.range',{labId,from:day+'T00:00',to:shift(day,7)+'T00:00'}),
      call<Choices>('bookings.options',{labId})
    ]);
    setBusy(false);
    if(!past.ok){setError(past.error.message);return}
    if(!current.ok){setError(current.error.message);return}
    if(!choices.ok){setError(choices.error.message);return}
    const booking=past.data.bookings.find(b=>b.id===run.bookingId);
    if(!booking || booking.status==='cancelled' || booking.status==='no_show'){
      setError('The original run is unavailable. Check the run log.');return;
    }
    const existing=current.data.bookings.find(b=>b.notes===note && b.status!=='cancelled' && b.status!=='no_show');
    setProposal({booking,zone:current.data.timeZone,existing,options:retestOffers(current.data,choices.data,booking,now)});
  };
  const offer=proposal?.options[selected];
  const save=async()=>{
    if(busy || !offer || !proposal)return;
    setBusy(true);setError('');
    const fresh=await getDeviation(labId,d.id);
    if(!fresh.ok){setError(fresh.error.message);setBusy(false);return}
    const snapshot=unwrapDeviation(fresh.data);
    const latest=snapshot.runs.find(r=>r.bookingId===run.bookingId);
    if(snapshot.status==='closed' || !latest || latest.rowVersion!==run.rowVersion || latest.disposition!=='retest'){
      setError('The decision changed. Reload the deviation before booking.');setBusy(false);return;
    }
    if(offer.start<=labLocal(new Date().toISOString(),proposal.zone)){
      setBusy(false);setError('This start time has passed. Refresh the openings.');return;
    }
    const {ownerId,projectKey,methodId,samples,setPoints}=proposal.booking;
    const r=await call<{booking:Booking;deduplicated:boolean}>('bookings.create',{
      labId,ownerId,projectKey,methodId,samples,setPoints,notes:note,
      instrumentId:offer.asset.id,start:offer.start,end:offer.end
    });
    setBusy(false);
    if(!r.ok){setError(r.error.message);return}
    if(r.data.booking.notes!==note){setError('This time is already booked. Refresh the openings.');return}
    setBooked(r.data.booking);setProposal(undefined);
  };
  const close=()=>{if(!busy){setProposal(undefined);setError('')}};
  if(booked)return <Button icon="calendar" onClick={()=>calendar(booked.instrumentId,labLocal(booked.start,tz))}>
    {booked.instrumentId} · {labLocal(booked.start,tz).replace('T',' ')}
  </Button>;
  return <>
    <Button icon="calendar" onClick={inspect} pending={!proposal && busy} pendingLabel="Checking times">Find retest slot</Button>
    {!proposal && error && <p className="bt-label bt-signal-text" role="alert">{error}</p>}
    {proposal && createPortal(<Dialog title={'Retest '+run.bookingId} onClose={close} footer={<>
      <Button variant="quiet" disabled={busy} onClick={close}>Cancel</Button>
      {proposal.existing?<Button variant="primary" onClick={()=>calendar(proposal.existing!.instrumentId,labLocal(proposal.existing!.start,proposal.zone))}>View booking</Button>
      :error?<Button pending={busy} onClick={inspect}>Refresh openings</Button>
      :offer?<Button variant="primary" pending={busy} pendingLabel="Booking" onClick={save}>Book {offer.asset.id}</Button>
      :<Button onClick={()=>navigate('/calendar')}>Browse bookings</Button>}
    </>}>
      <div className="af-repeat-spec">
        <strong>{proposal.booking.methodId} · {proposal.booking.projectKey}</strong>
        <p>{personName(d,proposal.booking.ownerId)} · {proposal.booking.samples.length} samples</p>
        <details><summary>Samples and set points</summary>
          <p>{proposal.booking.samples.join(', ') || 'No samples recorded'}</p>
          {Object.entries(proposal.booking.setPoints).map(([key,n])=>{
            const p=offer?.asset.parameters.find(x=>x.key===key);
            return <p key={key}>{p?.label || key.replaceAll('_',' ')} · {n==null?'Unknown':n+' '+(p?.setPointUnit || p?.unit || '')}</p>;
          })}
        </details>
      </div>
      {proposal.existing?<Notice title="Retest already booked">{proposal.existing.instrumentId} · {labLocal(proposal.existing.start,proposal.zone).replace('T',' ')} in {proposal.zone}</Notice>
      :offer?<>
        <div><h3 className="bt-strong">First opening on each matching instrument</h3>
          <p className="bt-label">Next 7 days · {proposal.zone} · {offer.asset.model}</p></div>
        <div className="af-repeat-options" role="group" aria-label="Available instruments">
          {proposal.options.map((o,i)=><button key={o.asset.id} type="button" disabled={busy} aria-pressed={selected===i} onClick={()=>choose(i)}>
            <strong>{o.asset.id}</strong><span>{o.asset.location}</span>
            <span>{dayName(o.start.slice(0,10),true)} · {o.start.slice(-5)}–{o.end.slice(-5)}</span>
          </button>)}
        </div>
        <p className="bt-label">Confirm this instrument is suitable. Booking copies the original run details and records {d.number} in the notes.</p>
      </>:<Notice title="No matching slot in the next 7 days">Check the calendar for other dates or approved alternatives.</Notice>}
      {error && <Notice title="Nothing booked" tone="signal">{error}</Notice>}
    </Dialog>,document.body)}
  </>;
}
