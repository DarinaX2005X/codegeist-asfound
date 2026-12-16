import { test } from 'node:test';
import assert from 'node:assert/strict';
import { booking, instrument, NOW, lab, people } from '../../tests/booking/fixtures';
import { retestOffers } from '../src/routes/calendar/retest';
import type { Asset, Choices, Schedule } from '../src/routes/calendar/model';

const asset=(id:string,over:Partial<Asset>={}):Asset=>({...instrument(id),health:'ok',bookable:true,...over});
const failed=asset('HPLC-3',{status:'locked',health:'locked',bookable:false});
const original=booking('R01','2026-12-12T18:00:00Z','2026-12-12T22:30:00Z',{
  instrumentId:failed.id,methodId:'ASSAY',setPoints:{column_oven_temp:40},samples:['S1','S2'],status:'completed'
});
const options=(instrumentIds:string[]|null=null):Choices=>({
  projects:[],me:null,people,methods:[{
    id:'ASSAY',name:'Assay',labId:lab.id,rowVersion:1,
    requirements:[{parameterKey:'column_oven_temp',tolerance:1,setPoint:40,instrumentIds}]
  }]
});
const schedule=(instruments:Asset[],bookings:Schedule['bookings']=[]):Schedule=>({
  instruments:[failed,...instruments],bookings,timeZone:lab.timeZone
});

test('retest suggestions preserve duration, use lab time, skip overlaps and sort by opening',()=>{
  const data=schedule([asset('HPLC-1'),asset('HPLC-2')],[
    booking('existing','2026-12-14T14:00:00Z','2026-12-14T17:30:00Z'),
    booking('cancelled','2026-12-14T14:00:00Z','2026-12-14T20:00:00Z',{instrumentId:'HPLC-2',status:'cancelled'})
  ]);
  assert.deepEqual(retestOffers(data,options(),original,NOW.toISOString()).map(o=>[o.asset.id,o.start,o.end]),[
    ['HPLC-2','2026-12-14T09:05','2026-12-14T13:35'],
    ['HPLC-1','2026-12-14T12:30','2026-12-14T17:00']
  ]);
});

test('locked, different model, mismatched calibration points and due dates cannot become alternatives',()=>{
  const data=schedule([
    asset('locked',{status:'locked'}),asset('other',{model:'Other model'}),
    asset('units',{parameters:[{...failed.parameters[0],unit:'°F'}]}),
    asset('different-points',{parameters:[{...failed.parameters[0],points:[25,35]}]}),
    asset('expired',{calibrationDue:'2026-12-13'}),asset('pending',{health:'pending_result'})
  ]);
  assert.deepEqual(retestOffers(data,options(),original,NOW.toISOString()),[]);
});

test('a method tied to specific instruments is honored, and an unknown method gives no suggestions',()=>{
  const data=schedule([asset('HPLC-1'),asset('HPLC-2')]);
  const matches=retestOffers(data,options(['HPLC-2','HPLC-3']),original,NOW.toISOString());
  assert.deepEqual(matches.map(o=>o.asset.id),['HPLC-2']);
  assert.equal(retestOffers(data,options(),{...original,methodId:null},NOW.toISOString()).length,0);
});

test('an overnight conflict is carried forward, and a free opening after calibration expires is excluded',()=>{
  const overnight=booking('existing','2026-12-14T13:00:00Z','2026-12-15T18:00:00Z');
  const data=schedule([asset('HPLC-1')],[overnight]);
  assert.equal(retestOffers(data,options(),original,NOW.toISOString())[0].start,'2026-12-15T13:00');
  const expires=schedule([asset('HPLC-1',{calibrationDue:'2026-12-14'})],[overnight]);
  assert.equal(retestOffers(expires,options(),original,NOW.toISOString()).length,0);
});
