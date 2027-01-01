import test from 'node:test';
import assert from 'node:assert/strict';
import {runKyHeartbeatOutageWatch as watch} from '../server-preparation/ky-heartbeat-outage-watch.js';
const start=1800000000-1800000000%3600,now=start+50*60;
function fixture(){
 const f={claims:new Set(),observations:[],deliveries:[],network:[],time:now,state:'scheduled_run_missing',failObservation:false,failDelivery:false,
  tables:['ky_heartbeat_outage_baseline','ky_heartbeat_outage_claims','ky_heartbeat_outage_deliveries','ky_heartbeat_outage_namespace','ky_heartbeat_outage_observations']};
 const db={prepare(sql){let args=[];const stmt={bind(...v){args=v;return stmt},
  async all(){if(sql.includes('sqlite_master'))return {success:true,results:f.tables.map(name=>({name}))};
   if(sql.includes('namespace'))return {success:true,results:[{namespace:'ky_heartbeat_outage_v1'}]};
   if(sql.includes('baseline'))return {success:true,results:[{start_slot:start,singleton:1}]};
   assert.fail(sql)},
  async run(){const slot=args[0];if(sql.includes('claims')){if(f.claims.has(slot))throw Error('duplicate');f.claims.add(slot);}
   else if(sql.includes('observations')){if(f.failObservation)return {success:false};f.observations.push(args);}
   else if(sql.includes('deliveries')){if(f.failDelivery)return {success:false};f.deliveries.push(args);}
   else assert.fail(sql);
   return {success:true,results:[{watch_slot:slot}]};}};return stmt}};
 f.env={KY_OUTAGE_DB:db,KY_OUTAGE_WATCH_ENABLED:'true',KY_OUTAGE_BASELINE:String(start),
  KY_OUTAGE_REVIEWED_MAIN_SHA:'a'.repeat(40),KY_OUTAGE_EMAIL_ACCOUNT:'f'.repeat(32),
  KY_OUTAGE_EMAIL_TOKEN:'fixture_only_'+'x'.repeat(40)};
 f.fetcher=async(url,opts)=>{f.network.push({url,body:JSON.parse(opts.body)});assert.equal(opts.method,'POST');
  assert.equal(new URL(url).origin,'https://api.cloudflare.com');assert.equal(opts.redirect,'manual');
  return Response.json({success:true,errors:[],result:{message_id:'fixture',delivered:['support@businesscheckai.com'],queued:[],permanent_bounces:[],suppressed_recipients:[]}})};
 f.run=(overrides={})=>watch({env:f.env,now,clock:()=>f.time,fetcher:f.fetcher,inspect:async()=>({state:f.state}),...overrides});
 return f;
}
test('missing heartbeat is durably observed and escalated once; does not allow healthy watcher',async()=>{
 const f=fixture();const r=await f.run();assert.equal(r.state,'provider_reported_delivered');
 assert.equal(r.continueWatch,false);assert.equal(r.paymentAllowed,false);assert.equal(f.observations.length,1);
 assert.equal(f.deliveries.length,1);assert.equal(f.network.length,1);
 assert.match(f.network[0].body.text,/scheduled_run_missing/);
 assert.equal((await f.run()).continueWatch,false);assert.equal(f.network.length,1);
});
test('verified or before-first status continues but never sends an email',async()=>{
 for(const state of ['verified','before_first_expected_heartbeat']){
  const f=fixture();f.state=state;assert.equal((await f.run()).continueWatch,true);assert.equal(f.network.length,0);
 }
});
test('disabled, wrong schema, late watch or failed observation never send',async()=>{
 for(const modify of [f=>f.env.KY_OUTAGE_WATCH_ENABLED='false',f=>f.tables.push('payment_ledger'),
  f=>f.failObservation=true,f=>f.time=now+300]){
  const f=fixture();modify(f);assert.equal((await f.run()).continueWatch,false);assert.equal(f.network.length,0);
 }
});
test('ambiguous delivery or missing record is not retried and never continues',async()=>{
 const f=fixture();let n=0;const fetcher=async()=>{n++;throw Error('ambiguous')};
 assert.equal((await f.run({fetcher})).state,'delivery_unverified');await f.run({fetcher});assert.equal(n,1);
 const g=fixture();g.failDelivery=true;assert.equal((await g.run()).continueWatch,false);
 await g.run();assert.equal(g.network.length,1);
});
