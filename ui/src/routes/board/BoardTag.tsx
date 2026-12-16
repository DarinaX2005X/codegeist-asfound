import { Button } from '../../kit/components/controls';
import { StateWord, type StateKind } from '../../kit/components/display';
import { dayYear } from '../../kit/object/time';
import { Link, useRouter } from '../../app/router';
import { labLocal, traceOf, type BoardInstrument } from './model';

const state: Record<BoardInstrument['health'], [StateKind,string]> = {
  locked:['locked','Locked'], out_of_service:['locked','Out of service'], overdue:['overdue','Overdue'],
  due_soon:['due-soon','Due soon'], pending_result:['outside','Result pending'], ok:['in-tolerance','Available'],
};

const signed = (n:number) => n>0 ? '+'+n : String(n).replace('-','−');

function spark(inst:BoardInstrument, zone:string, now:string) {
  const traced = traceOf(inst,zone);
  if(!traced) return <span className="bt-label">No parameters</span>;
  const end=Date.parse(now+'Z'), duration=42*86400000;
  const seen=traced.evidence.filter(e=>Date.parse(e.at+'Z')>=end-duration && Date.parse(e.at+'Z')<=end);
  if(!seen.length) return <span className="bt-label">No recent readings</span>;
  const scale=13/Math.max(1.4,...seen.map(e=>Math.abs(e.error)/traced.parameter.limit));
  const points=seen.map(e=>({x:3+144*(1-(end-Date.parse(e.at+'Z'))/duration),y:17-scale*e.error/traced.parameter.limit,...e}));
  const last=points.at(-1)!;
  return <figure title={traced.parameter.label+' / '+last.at.slice(0,10)+' / '+signed(last.error)+' '+traced.parameter.unit}>
    <svg viewBox="0 0 150 34" role="img" aria-label={traced.parameter.label+', latest as-found error '+signed(last.error)+' '+traced.parameter.unit}>
      <rect x="2" y={17-scale} width="146" height={2*scale} fill="var(--bt-band)"/>
      {[3,27,51,75,99,123,147].map(x=><path key={x} d={'M'+x+' 3v28'} stroke="var(--bt-rule)" strokeWidth=".75"/>)}
      <path d="M2 17H148" stroke="var(--bt-edge)" strokeDasharray="2 3"/>
      <polyline points={points.map(v=>v.x+','+v.y).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.3"/>
      {points.map(e=><circle key={e.id} cx={e.x} cy={e.y} r={e===last?3:1.7} fill={e.pass?'currentColor':'var(--bt-signal)'} />)}
    </svg>
    <figcaption className="bt-label">{traced.parameter.label}</figcaption>
  </figure>;
}

export function BoardTag({inst,timeZone,now}:{inst:BoardInstrument;timeZone:string;now:string}) {
  const {navigate}=useRouter();
  const id=encodeURIComponent(inst.id),dev=inst.openDeviation;
  const [sign,word]=state[inst.health];
  const last=[...inst.lastGoodEvidence].filter(g=>g.measuredAt).sort((a,b)=>Date.parse(b.measuredAt!)-Date.parse(a.measuredAt!))[0];
  const todo=dev?dev.affected-dev.decided:0;
  const date=dayYear(inst.calibrationDue);
  const reason=dev ? dev.number + (todo?' / '+todo+' to decide':'') : inst.lockReason
    || (inst.pendingVisit ? 'Visit on '+dayYear(labLocal(inst.pendingVisit.measuredAt,timeZone).slice(0,10))
      : inst.daysToDue<0 ? -inst.daysToDue+' days late' : 'Due '+date);
  const action=dev ? ['Review', '/deviation/'+encodeURIComponent(dev.id)] :
    inst.pendingVisit || inst.health==='overdue' ? ['Record result','/impact/new?instrument='+id] :
    inst.status!=='in_service' ? ['View record','/instrument/'+id]: ['Book','/calendar?instrument='+id];
  return <article className="af-register-row" aria-label={inst.id+', '+word}>
    <div className="af-register-id">
      <Link className="af-register-link" to={'/instrument/'+id}>{inst.id}</Link>
      <p className="bt-label" title={inst.model || inst.name}>{inst.model||inst.name}</p>
    </div>
    <div className="af-register-place"><p>{inst.location||'Unassigned'}</p><span className="bt-label">{inst.serial}</span></div>
    <div className="af-register-chart">{spark(inst,timeZone,now)}</div>
    <div className="af-register-good">{last ? <><time>{dayYear(labLocal(last.measuredAt!,timeZone).slice(0,10))}</time>
      <p className="bt-label">{last.checkCode||'Calibration'}</p></>:<span className="bt-label">None recorded</span>}</div>
    <div className="af-register-state">
      <StateWord kind={sign}>{word}</StateWord><p className="bt-label" title={reason}>{reason}</p>
      {inst.maintenance && inst.maintenance.state!=='ok' && <p className="bt-label">Service due {dayYear(inst.maintenance.due)}</p>}
    </div>
    <div className="af-register-action"><Button variant={todo?'primary':'secondary'} onClick={()=>navigate(action[1])}>{action[0]}</Button></div>
  </article>;
}

// A signed scale, shared by an incoming certificate and its saved version. Keep both
// acceptance boundaries visible even when the result is far outside them.
export function Certificate({inst,primary}:{inst:BoardInstrument;primary:boolean}) {
  const {navigate}=useRouter();
  const event=[...(inst.recentEvidence||[])].reverse().find(e=>e.kind==='calibration');
  if(!event) return null;
  let results=event.results;
  const pending=inst.pendingVisit?.evidenceId===event.id;
  if(pending && event.note) {
    try{results=JSON.parse(event.note).certificate||[];}catch{results=[];}
  }
  const param=inst.parameters.find(p=>p.key===(inst.id==='HPLC-3'?'column_oven_temp':'mass_10g'));
  const values=results.filter(r=>r.parameterKey===param?.key && typeof r.asFoundError==='number');
  const worst=values.sort((a,b)=>Math.abs(b.asFoundError!)-Math.abs(a.asFoundError!))[0];
  const value=worst?.asFoundError;
  const id=encodeURIComponent(inst.id);
  const dev=inst.openDeviation;
  const target=dev ? '/deviation/'+encodeURIComponent(dev.id) : pending ? '/impact/new?instrument='+id : '/impact/'+encodeURIComponent(event.id);
  const caption=inst.id==='HPLC-3'?'Column oven':'Reference weight';
  const action=dev?'Review '+dev.number:!pending?'View result':inst.id==='HPLC-3'?'Review HPLC-3 oven':'Trace W-010';
  const limit=param?.acceptanceLimit||1;
  const half=Math.max(limit*1.85,Math.abs(value??0)*1.18);
  const offset=(n:number)=>100+96*n/half;
  const out=typeof value==='number' && Math.abs(value)>limit;
  return <div className="af-cert-slip">
    <div className="af-cert-name"><h2 className="bt-heading"><span>{inst.id}</span> {caption}</h2>
      <p className="bt-label">{pending?'Certificate ready':dev?dev.decided+' of '+dev.affected+' decisions recorded':'Result recorded'}</p>
    </div>
    <div className="af-cert-measure">
      <div><strong className={out?'bt-signal-text':''}>{value==null?'Unknown':signed(value)+' '+param?.unit}</strong>
        <p className="bt-label">As found{worst?.point!=null?' at '+worst.point+' '+(param?.setPointUnit||param?.unit):''}</p></div>
      {param && value!=null && <figure aria-label={'Error limit ±'+limit+' '+param.unit}>
        <svg viewBox="0 0 200 38" aria-hidden>
          <rect x={offset(-limit)} y="5" width={offset(limit)-offset(-limit)} height="24" fill="var(--bt-inset)"/>
          {Array.from({length:33},(_,k)=><path key={k} d={'M'+(4+6*k)+' 29v-'+(k%4===0?10:5)} stroke="var(--bt-edge)" />)}
          <path d="M4 29H196" stroke="currentColor"/>
          {[-limit,limit].map(n=><path key={n} d={'M'+offset(n)+' 5v24'} stroke="currentColor" strokeWidth="1.3"/>)}
          <path d={'M'+offset(value)+' 5v28'} stroke={out?'var(--bt-signal)':'currentColor'} strokeWidth="3"/>
          <circle cx={offset(value)} cy="6" r="4.5" fill={out?'var(--bt-signal)':'currentColor'}/>
        </svg>
        <figcaption className="bt-label">Limit ±{limit} {param.unit}</figcaption>
      </figure>}
    </div>
    <div className="af-cert-bottom"><p className="bt-label">{inst.id==='HPLC-3'?'Compare each run with its method.':'Follow checks that used this weight.'}</p>
      <Button variant={primary?'primary':'secondary'} onClick={()=>navigate(target)}>{action}</Button></div>
  </div>;
}
