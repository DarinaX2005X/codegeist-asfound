import { useState } from 'react';
import type { Triaged } from '../../kit/domain/triage';
import { day } from '../../kit/object/time';
import './scale.css';

// The bracket is the method tolerance. Only place a measurement when the
// assessment applied one. A verdict can also follow from missing evidence.
export function RunScale({items,unit,floor=0}:{items:Triaged[];unit:string;floor?:number}){
  const [selected,select]=useState<string>();
  const runs=items.filter(t=>t.verdict!=='outside').sort((a,b)=>a.run.start.localeCompare(b.run.start));
  const count=runs.filter(t=>t.verdict==='affected').length;
  const current=runs.find(t=>t.run.id===selected);
  const extent=runs.reduce((m,t)=>Math.max(m,t.method.tolerance,Math.abs(t.error??0)),floor)||1;
  const compact=runs.length>28;
  if(!runs.length)return null;
  return <section className="af-scale bt-on-field" aria-label="Run assessment">
    <div className="af-result">
      <div className="af-reading-total" aria-live="polite">
        <b key={count}>{count}</b>
        <span>of {runs.length} {runs.length===1?'run':'runs'}<br/>{count===1?'needs':'need'} review</span>
      </div>
      <div className="af-key"><span>Review</span><span>Cleared</span>{!compact && runs.some(t=>t.error===null)&&<span>Not applied</span>}</div>
    </div>
    <div className={'af-rack'+(compact?' af-rack--dense':'')} role="group" aria-label="Runs in time order">
      {runs.map(({run,method,verdict,error,reason},i)=>{
        const height=method.tolerance/extent*84;
        const position=(error??0)/extent*42;
        return <button type="button" key={run.id} className={verdict}
          aria-label={`Run ${i+1}, ${run.person}, ${verdict}. ${reason}`}
          aria-pressed={run.id===selected}
          onClick={()=>select(selected===run.id?undefined:run.id)}>
          <span className="af-probe" aria-hidden="true">
            {height>0 && <span className="af-bracket" style={{height:height+'%'}}/>}
            <i className={error===null?'af-no-reading':''} style={{bottom:`calc(${50+position}% + ${verdict==='affected' && error!==null && Math.abs(error)>method.tolerance?Math.sign(error)*Math.min(9,Math.max(0,(42-Math.abs(position))*1.2)):0}px)`}}/>
          </span>
          {!compact && <span className="af-ordinal" aria-hidden="true">{String(i+1).padStart(2,'0')}</span>}
        </button>;
      })}
    </div>
    <div className="af-inspect" aria-live="polite">{current?
      <span><strong>{current.run.id}, {current.run.person}, {day(current.run.start)}. </strong>{current.reason}</span>:
      <><span>{day(runs[0].run.start)}</span><span>{compact?'Run decisions':`Method tolerance (${unit})`}</span><span>{day(runs[runs.length-1].run.start)}</span></>}
    </div>
  </section>;
}
