import test from 'node:test';
import assert from 'node:assert/strict';
import {createKyMonitorClock} from '../server-preparation/ky-monitor-clock-worker.js';
import {invokeKyMonitor} from '../server-preparation/ky-monitor-scheduled-client.js';
const t=Date.UTC(2027,0,1),minute=60000,token='a'.repeat(64);
const response=(body,status=200,headers={'cache-control':'no-store'})=>Response.json(body,{status,headers});
const env=role=>({KY_CLOCK_ENABLED:'true',KY_CLOCK_ROLE:role,KY_CLOCK_TOKEN:token});
test('distinct UTC scan and watch clock roles perform only exact single monitor POST',async()=>{
 for(const [role,cron,min,body] of [['scan','5 * * * *',5,{state:'no_review_items',acknowledged:false,paymentAllowed:false}],['watch','20,50 * * * *',20,{state:'healthy',paymentAllowed:false}],['watch','20,50 * * * *',50,{state:'healthy',paymentAllowed:false}]]){
  let calls=0;
  const w=createKyMonitorClock(role,{now:()=>t+(min+1)*minute,fetcher:async(url,options)=>{
   calls++;assert.equal(url,'https://businesscheckai.com/api/ky-monitor-operation');assert.equal(options.method,'POST');assert.equal(options.redirect,'manual');
   assert.deepEqual(JSON.parse(options.body),{action:role});assert.equal(options.headers.Authorization,'Bearer '+token);
   return response(body);
  }});
  assert.equal(w.fetch().status,404);
  assert.equal(await w.scheduled({cron,scheduledTime:t+min*minute},env(role)),body.state);assert.equal(calls,1);
 }
});
test('disabled, mismatched, early, late, wrong cron and malformed events make no call',async()=>{
 for(const role of ['scan','watch']){
  const min=role==='scan'?5:20,cron=role==='scan'?'5 * * * *':'20,50 * * * *',due=t+min*minute,end=due+(role==='scan'?10:5)*minute;
  for(const [event,settings,clock] of [
   [{cron,scheduledTime:due},{...env(role),KY_CLOCK_ENABLED:'false'},due],
   [{cron,scheduledTime:due},env(role==='scan'?'watch':'scan'),due],
   [{cron,scheduledTime:due},env(role),due-1],
   [{cron,scheduledTime:due},env(role),end],
   [{cron:'* * * * *',scheduledTime:due},env(role),due],
   [{cron,scheduledTime:due+minute},env(role),due+minute],
   [{cron,scheduledTime:due+1},env(role),due+1],
   [{cron,scheduledTime:due},{...env(role),KY_CLOCK_TOKEN:'invalid'},due]
  ]){
   let calls=0;const w=createKyMonitorClock(role,{now:()=>clock,fetcher:async()=>{calls++;return response({})}});
   await assert.rejects(w.scheduled(event,settings),/review/);assert.equal(calls,0);
  }
 }
});
test('heartbeat is read only at exact monitor action; accepts only explicit verified/reviewed states',async()=>{
 let calls=0;for(const state of ['watch_coverage_verified','watch_coverage_reviewed']){
  assert.equal(await invokeKyMonitor({action:'heartbeat',token,fetcher:async(url,o)=>{calls++;assert.equal(JSON.parse(o.body).action,'heartbeat');return response({state,paymentAllowed:false});}}),state);
 }
 assert.equal(calls,2);
});
test('ambiguous coverage, failure, duplicate and unsafe responses never retry or report success',async()=>{
 for(const make of [()=>response({state:'provider_reported_delivered',acknowledged:false,paymentAllowed:false},503),()=>response({state:'watch_already_recorded',paymentAllowed:false},409),()=>response({state:'healthy',paymentAllowed:true}),()=>response({state:'healthy',paymentAllowed:false,private:'fictional'}),()=>response({state:'healthy',paymentAllowed:false},200,{'cache-control':'public'}),()=>{throw Error('fictional secret');}]){
  let calls=0;await assert.rejects(invokeKyMonitor({action:'watch',token,fetcher:async()=>{calls++;return make()}}),/^Error: Monitoring requires independent operator review; do not retry this interval\.$/);assert.equal(calls,1);
 }
});
test('deployed watcher prerequisite must pass before application watch; late or missing proof blocks it',async()=>{
 let calls=0,checked=0;const due=t+20*minute;
 const event={cron:'20,50 * * * *',scheduledTime:due};
 const fetcher=async()=>{calls++;return response({state:'healthy',paymentAllowed:false})};
 const denied=createKyMonitorClock('watch',{now:()=>due,fetcher,beforeWatch:async()=>{checked++;return {continueWatch:false}}});
 await assert.rejects(denied.scheduled(event,env('watch')),/review/);
 assert.equal(checked,1);assert.equal(calls,0);
 let actual=due;
 const late=createKyMonitorClock('watch',{now:()=>actual,fetcher,beforeWatch:async()=>{actual=due+5*minute;return {continueWatch:true}}});
 await assert.rejects(late.scheduled(event,env('watch')),/review/);assert.equal(calls,0);
 const allowed=createKyMonitorClock('watch',{now:()=>due,fetcher,beforeWatch:async()=>({continueWatch:true})});
 assert.equal(await allowed.scheduled(event,env('watch')),'healthy');assert.equal(calls,1);
 const guarded=createKyMonitorClock('watch',{now:()=>due,fetcher,beforeWatch:async()=>{assert.fail('invalid token must stop before proof')}});
 await assert.rejects(guarded.scheduled(event,{...env('watch'),KY_CLOCK_TOKEN:'invalid'}),/review/);
});
