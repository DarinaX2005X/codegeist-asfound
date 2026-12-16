import { useState } from 'react';
import type { Triaged } from '../../kit/domain/triage';
import { Icon } from '../../kit/components/Icon';
import { day } from '../../kit/object/time';
import './scale.css';

interface Props {
  items: Triaged[];
  unit: string;
  floor?: number;
  baseline?: Triaged[];
  reference?: string;
}

// Keep the engine's decision separate from the meter. A method may be
// unaffected for reasons other than the amount of error, or lack a reading.
export function RunScale({items,unit,floor=0,baseline,reference}:Props) {
  const [selected,select]=useState<string>();
  const [explore,setExplore]=useState<'affected'|'cleared'>();
  const runs=items.filter(t=>t.verdict!=='outside').sort((a,b)=>a.run.start.localeCompare(b.run.start));
  const count=runs.filter(t=>t.verdict==='affected').length;
  const previous=new Set(baseline?.filter(t=>t.verdict==='affected').map(t=>t.run.id));
  const additions=baseline?runs.filter(t=>t.verdict==='affected' && !previous.has(t.run.id)):[];
  const removed=runs.filter(t=>t.verdict==='cleared' && previous.has(t.run.id));
  const added=new Set([...additions,...removed].map(t=>t.run.id));
  const extraOwners=Array.from(new Set(additions.map(t=>t.run.person)));
  const current=runs.find(t=>t.run.id===selected);
  const extent=runs.reduce((m,t)=>Math.max(m,t.method.tolerance,Math.abs(t.error??0)),floor)||1;
  const compact=runs.length>24;
  const group=runs.filter(t=>t.verdict===explore);
  const toggle=(verdict:'affected'|'cleared')=>{
    select(undefined);
    setExplore(explore===verdict?undefined:verdict);
  };
  if(!runs.length)return null;
  const changed=additions.length>0 || removed.length>0;
  const changes=(list:Triaged[])=>list.length<=3?list.map(t=>t.run.id).join(' + '):list.length+' runs';
  const affectedSamples=new Set((explore?group:runs.filter(t=>t.verdict==='affected')).flatMap(t=>t.run.samples));
  return <section className="af-scale bt-on-field" aria-label="Run assessment">
    <div className="af-result">
      <div className="af-reading-total" aria-live="polite">
        <b key={count}>{count}</b>
        <span>of {runs.length} {runs.length===1?'run':'runs'}<br/>{count===1?'needs':'need'} review</span>
      </div>
      <div className="af-key" role="group" aria-label="Highlight runs">
        <button type="button" aria-pressed={explore==='affected'} onClick={()=>toggle('affected')}>Review</button>
        <button type="button" aria-pressed={explore==='cleared'} onClick={()=>toggle('cleared')}>{runs.length-count} cleared</button>
      </div>
    </div>
    <div className={'af-rack'+(compact?' af-rack--dense':'')} role="group" aria-label="Runs in time order">
      {runs.map(({run,method,verdict,error,reason},i)=>{
        const measured=error!==null;
        const limit=method.tolerance/extent;
        const amount=Math.abs(error??0)/extent;
        const shortId=run.id.length<=4?run.id:String(i+1).padStart(2,'0');
        return <button type="button" key={run.id} className={verdict}
          aria-label={`${run.id}, ${run.person}, ${verdict==='affected'?'review':'cleared'}. ${reason}`}
          aria-pressed={run.id===selected}
          data-dim={explore && explore!==verdict || undefined}
          data-new={added.has(run.id)||undefined}
          onKeyDown={e=>{
            const d=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0;
            if(e.key==='Escape'){select(undefined);setExplore(undefined);}
            if(!d)return;
            e.preventDefault();
            const n=(i+d+runs.length)%runs.length;
            (e.currentTarget.parentElement!.children[n] as HTMLButtonElement).focus();
            select(runs[n].run.id);
          }}
          onClick={()=>{select(selected===run.id?undefined:run.id);setExplore(undefined)}}>
          <span className="af-probe" aria-hidden="true">
            {compact ? <i/> : measured ? <>
              <span className="af-liquid" style={{transform:`scaleY(${amount})`}}/>
              <span className="af-cap" style={{transform:`translateY(${-amount*100}%)`}}/>
              {limit>0 && <span className="af-limit" style={{bottom:limit*100+'%'}}/>}
            </> : <span className="af-no-reading">∕</span>}
          </span>
          {!compact && <span className="af-ordinal" aria-hidden="true">{shortId}</span>}
        </button>;
      })}
    </div>
    <div className="af-scale-guide">
      {!compact && <span><i/>Method limit ({unit})</span>}
      {!compact && runs.some(t=>t.error===null) && <span>∕ No reading applied</span>}
      <time>{day(runs[0].run.start)} – {day(runs[runs.length-1].run.start)}</time>
    </div>
    <div className="af-inspect" aria-live="polite">
      {current ? <>
        <div><strong>{current.run.id} · {current.run.person}</strong> <span>{current.run.methodId} · {current.run.samples.length} {current.run.samples.length===1?'sample':'samples'}</span>
          <p>{current.reason}</p></div>
        <button type="button" onClick={()=>select(undefined)} aria-label="Close run details"><Icon name="close" size={18}/></button>
      </> : explore ? <>
        <div><strong>{group.length} {explore==='cleared'?'cleared':'for review'}</strong> · {affectedSamples.size} unique samples
          <p>{group.length?group.slice(0,12).map(t=>t.run.id).join(' · ')+(group.length>12?' …':''):'No matching runs'}</p></div>
        <button type="button" aria-label="Show all runs" onClick={()=>setExplore(undefined)}><Icon name="close" size={18}/></button>
      </> : changed ? <div className="af-shift" data-reduced={!additions.length}>
        <strong>{additions.length>0 && changes(additions)+' added to review'}
          {additions.length>0 && removed.length>0 && ' · '}
          {removed.length>0 && changes(removed)+' now cleared'}</strong>
        <p>{extraOwners.length===1?extraOwners[0]+' · ':''}Compared with {reference || 'the original reading'}</p>
      </div> : <>
        <div><strong>{affectedSamples.size} unique samples</strong> <span className="af-review-copy">in flagged runs</span></div>
        <span>Pick a run to see why</span>
      </>}
    </div>
  </section>;
}
