// Standalone fictional Worker. Never attach to Pages, a customer DB, a live
// provider credential, a custom business domain or an unattended schedule.
// Synthetic clocks/transports are intentional; no actual alert or payment.
import {openKyFictionalMonitorJournal} from '../server-preparation/ky-monitor-journal.js';
import {authorized} from '../server-preparation/ky-monitor-auth.js';
import {deliverKyMonitorAlert} from '../server-preparation/ky-commercial-alert-delivery.js';
const base=1800000000;
const roles=['scan','watch','heartbeat','receipt','review'];
const hex=v=>Array.from(v,x=>x.toString(16).padStart(2,'0')).join('');
const hash=async v=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
const check=(v)=>{if(v!==true)throw Error('Fictional rehearsal assertion failed');};
const reply=(v,status)=>Response.json({fictional:true,paymentAllowed:false,...v},{status,headers:{'Cache-Control':'no-store'}});
// Some HTTP transports represent a zero-byte POST as an empty stream rather
// than null. Inspect a bounded number of chunks and require explicit EOF;
// even one byte, an unbounded stream, or a read error must fail before claim.
async function hasNoBody(request){
 if(request.body===null)return true;
 let reader;
 try{
  reader=request.body.getReader();
  for(let i=0;i<2;i++){
   const {done,value}=await reader.read();
   if(done===true)return true;
   if(!(value instanceof Uint8Array)||value.byteLength!==0)return false;
  }
  return false;
 }catch{return false;}finally{if(reader){void reader.cancel().catch(()=>{});reader.releaseLock();}}
}
const fixtureConfig={KY_ALERT_DELIVERY_ENABLED:'true',KY_ALERT_CF_ACCOUNT:'0'.repeat(32),
 KY_ALERT_CF_TOKEN:'fictional'.repeat(5),KY_ALERT_FROM:'monitor@alerts.businesscheckai.com',KY_ALERT_TO:'support@businesscheckai.com'};
const fixtureOrigin='https://fictional.invalid';
const makeRequest=(token,cookie=false)=>new Request(fixtureOrigin,{method:'POST',headers:{Authorization:'Bearer '+token,...(cookie?{Cookie:'fictional=yes'}:{})}});
async function runScenario(journal,db){
 const tokens=roles.map(()=>hex(crypto.getRandomValues(new Uint8Array(32))));
 const digests=await Promise.all(tokens.map(hash));
 const permit=async(role,request)=>authorized(request,digests[roles.indexOf(role)],digests);
 for(let i=0;i<roles.length;i++){
  for(let k=0;k<roles.length;k++)check(await permit(roles[i],makeRequest(tokens[k]))===(i===k));
  check(!await permit(roles[i],makeRequest(tokens[i],true)));
 }
 // Role separation uses the same exact digest gate as the live service. These
 // are internal random fixture requests, not independent real schedulers.
 async function invoke(role,token,fn){check(await permit(role,makeRequest(token)));return fn();}
 const act=(role,fn)=>invoke(role,tokens[roles.indexOf(role)],fn);
 let sends=0;
 async function scan(now,mode){
  return act('scan',async()=>{
   const slot=await journal.claim(now);
   if(slot===null)return 'claim_denied';
   const result=await deliverKyMonitorAlert({env:fixtureConfig,intervalStart:slot,maxPages:8,
    readPage:async({kind})=>{
     if(mode==='invalid'&&kind==='hold')return {};
     const review=mode==='queued'&&kind==='hold';
     return {monitorComplete:true,hasMore:false,nextCursor:null,checked:review?1:0,
      [kind==='hold'?'issues':'items']:review?[{attemptId:'fictional_internal_reference',reason:'renewal_hold_missing'}]:[],paymentAllowed:false};
    },
    recordScan:coverage=>journal.scan(slot,coverage,now),
    claim:()=>journal.sendClaim(slot,now),
    record:state=>journal.record(slot,state,now),
    // Explicitly no network. Unexpected inputs fail within this stub;
    // no provider endpoint can be contacted by the rehearsal.
    fetcher:async(url,opts)=>{
     check(url==='https://api.cloudflare.com/client/v4/accounts/'+'0'.repeat(32)+'/email/sending/send');
     check(opts.method==='POST');const body=JSON.parse(opts.body);
     check(!JSON.stringify(body).includes('fictional_internal_reference'));
     ++sends;
     if(mode==='invalid')return new Response(null,{status:400});
     check(mode==='queued');
     return Response.json({success:true,errors:[],result:{message_id:'fictional-only',delivered:[],queued:[fixtureConfig.KY_ALERT_TO],permanent_bounces:[],suppressed_recipients:[]}});
    }
   });
   check(result.paymentAllowed===false&&result.acknowledged===false);
   return result.state;
  });
 }
 const watch=async now=>(await act('watch',()=>journal.watch(now,base))).state;
 const heartbeat=async now=>(await act('heartbeat',()=>journal.heartbeat(now,base))).state;
 const review=async(kind,slot,evidence,evidenceWatch,now)=>act('review',()=>journal.review(kind,slot,evidence,evidenceWatch,'fictional_reviewer',now,base));
 await journal.baseline(base);
 check(await scan(base+300,'clean')==='no_review_items');
 check(await scan(base+301,'clean')==='claim_denied');
 check(await watch(base+1199)==='watch_window_missed');
 check(await watch(base+1200)==='healthy');
 check(await watch(base+1201)==='watch_already_recorded');
 check(await heartbeat(base+1500)==='watch_coverage_verified');
 check(await scan(base+901,'clean')==='claim_denied');
 // Second half-hour watchdog deliberately omitted.
 check(await heartbeat(base+3300)==='escalation_required');
 const s2=base+3600,s3=base+7200,s4=base+10800,s5=base+14400;
 check(await scan(s2+300,'queued')==='queued_unverified');
 check(await scan(s2+301,'queued')==='claim_denied');
 check(await watch(s2+1200)==='healthy');
 check(await watch(s2+3000)==='escalation_required');
 check(await heartbeat(s2+3300)==='escalation_required');
 check(await act('receipt',()=>journal.acknowledge(s2,'fictional_ack_operator',s2+3301)));
 check(!await act('receipt',()=>journal.acknowledge(s2,'fictional_ack_operator_2',s2+3302)));
 check(await scan(s3+300,'clean')==='no_review_items');
 check(await watch(s3+1200)==='healthy');
 check(await review('watch_gap',base+1800,s3,s3,s3+1201));
 check(await review('watch_escalation',s2+1800,s3,s3,s3+1202));
 check(!await review('watch_gap',base+1800,s3,s3,s3+1203));
 check(await heartbeat(s3+1500)==='watch_coverage_reviewed');
 check(await watch(s3+3000)==='healthy');
 check(await scan(s4+300,'invalid')==='delivery_failed');
 check(await watch(s4+1200)==='escalation_required');
 check(await watch(s4+3000)==='escalation_required');
 check(await scan(s5+300,'clean')==='no_review_items');
 check(await review('run_failure',s4,s5,null,s5+301));
 check(await watch(s5+1200)==='healthy');
 check(await review('watch_escalation',s4,s5,s5,s5+1201));
 check(await review('watch_escalation',s4+1800,s5,s5,s5+1202));
 check(await heartbeat(s5+1500)==='watch_coverage_reviewed');
 // Independently query original durable observations. Neither disposition
 // nor receipt may rewrite the provider outcome; absent slot stays absent.
 const runs=await db.prepare('SELECT slot,scan_state,transport_state,acknowledged_by FROM ky_monitor_runs ORDER BY slot').all();
 const watchRows=await db.prepare('SELECT slot,state FROM ky_monitor_watch ORDER BY slot').all();
 const reviews=await db.prepare('SELECT kind,slot,reviewed_by FROM ky_monitor_dispositions ORDER BY slot,kind').all();
 check(runs.success===true&&runs.results.length===5&&sends===2);
 check(runs.results[1].transport_state==='queued_unverified'&&runs.results[1].acknowledged_by==='fictional_ack_operator');
 check(runs.results[3].scan_state==='incomplete'&&runs.results[3].transport_state==='delivery_failed'&&runs.results[3].acknowledged_by===null);
 check(watchRows.success===true&&watchRows.results.length===8&&watchRows.results.every(r=>r.slot!==base+1800));
 check(reviews.success===true&&reviews.results.length===5&&reviews.results.every(r=>r.reviewed_by==='fictional_reviewer'));
 return {state:'fixture_passed',rolePairsChecked:25,sampleRuns:5,originalWatchRecords:8,appendOnlyDispositions:5,simulatedTransportAttempts:sends,actualProviderRequests:0,actualHumanAcknowledgement:false,actualScheduleVerified:false};
}
export default {async fetch(request,env){
 // No public browser access, no arbitrary case/date/data input and never
 // deploy with enabled production URLs or a real provider binding.
 if(request.method!=='POST'||new URL(request.url).pathname!=='/run-fictional-monitor'||new URL(request.url).search||
  env.KY_LAB_ENABLED!=='true'||Object.keys(env).some(k=>!['LAB_DB','KY_LAB_ENABLED','KY_LAB_TRIGGER_DIGEST'].includes(k)))return reply({state:'disabled'},404);
 if(!await authorized(request,env.KY_LAB_TRIGGER_DIGEST,[env.KY_LAB_TRIGGER_DIGEST]))return reply({state:'unauthorized'},401);
 // Exact no-body command; no caller-supplied IDs, clock or fixture.
 if(!await hasNoBody(request))return reply({state:'invalid_request'},400);
 let claimed=false,db=env.LAB_DB;
 try{
  const journal=await openKyFictionalMonitorJournal(db);
  await journal.baseline(base);
  const started=Math.floor(Date.now()/1000);
  const r=await db.prepare("INSERT INTO ky_monitor_fictional_attempt(id,state,started_at) VALUES(1,'running',?) ON CONFLICT(id) DO NOTHING RETURNING id,state").bind(started).all();
  if(r.success!==true||!Array.isArray(r.results)||r.results.length!==1||r.results[0].id!==1||r.results[0].state!=='running')return reply({state:'already_claimed_or_unverified'},409);
  claimed=true;
  const outcome=await runScenario(journal,db);
  const end=await db.prepare("UPDATE ky_monitor_fictional_attempt SET state='passed',completed_at=? WHERE id=1 AND state='running' RETURNING state").bind(Math.floor(Date.now()/1000)).all();
  check(end.success===true&&end.results.length===1&&end.results[0].state==='passed');
  return reply(outcome,200);
 }catch{
  if(claimed)try{await db.prepare("UPDATE ky_monitor_fictional_attempt SET state='failed',completed_at=? WHERE id=1 AND state='running'").bind(Math.floor(Date.now()/1000)).run();}catch{}
  return reply({state:'fixture_failed_or_unverified'},503);
 }
}};
