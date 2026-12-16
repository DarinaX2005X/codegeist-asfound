import type { Booking } from '@domain/types';
import { labLocal } from '../board/model';
import { blocked, onDate, opening, shift, toRuns, type Asset, type Choices, type Interval, type Schedule } from './model';

export interface Offer extends Interval { asset:Asset }

// A match is a scheduling suggestion. The lab still approves the substitute.
// Preserve the actual recorded points, including unknowns. Do not silently
// substitute a method restricted to a different instrument.
export function retestOffers(schedule:Schedule, choices:Choices, original:Booking, now:string):Offer[]{
  const source=schedule.instruments.find(i=>i.id===original.instrumentId);
  const method=choices.methods.find(m=>m.id===original.methodId);
  if(!source?.model || !method)return [];
  const required=method.requirements.filter(r=>r.tolerance!=='not_used' &&
    (!r.instrumentIds || r.instrumentIds.includes(source.id)) &&
    source.parameters.some(p=>p.key===r.parameterKey));
  if(!required.length)return [];
  const byInstrument=toRuns(schedule,choices);
  const duration=Math.ceil((Date.parse(original.end)-Date.parse(original.start))/60000);
  if(!(duration>=5))return [];
  const local=labLocal(now,schedule.timeZone);
  const offers:Offer[]=[];
  for(const asset of schedule.instruments){
    if(!asset.bookable || asset.kind!==source.kind || asset.model!==source.model || asset.health==='pending_result')continue;
    if(required.some(r=>r.instrumentIds && !r.instrumentIds.includes(asset.id)))continue;
    if(!source.parameters.every(p=>asset.parameters.some(other=>other.key===p.key &&
      p.unit===other.unit && (p.setPointUnit||p.unit)===(other.setPointUnit||other.unit) &&
      p.points.length===other.points.length && p.points.every((n,i)=>n===other.points[i]))))continue;
    const runs=byInstrument.get(asset.id)??[];
    for(let d=0;d<7;d++){
      const day=shift(local.slice(0,10),d);
      if(blocked(asset,day))continue;
      const gap=opening(day,onDate(runs,day),'09:00',duration,local);
      if(gap && gap.start>local){offers.push({asset,...gap});break}
    }
  }
  return offers.sort((a,b)=>a.start.localeCompare(b.start)||a.asset.id.localeCompare(b.asset.id));
}
