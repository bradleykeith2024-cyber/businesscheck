import {inspectKyHeartbeatRunCoverage} from './ky-heartbeat-run-coverage.js';

const states=new Set(['verified','before_first_expected_heartbeat','configuration_unavailable','watch_window_missed','run_coverage_ambiguous','scheduled_run_missing','scheduled_run_unverified','heartbeat_job_unverified','heartbeat_step_unverified','github_evidence_unavailable']);
const tableNames=['ky_heartbeat_outage_baseline','ky_heartbeat_outage_claims','ky_heartbeat_outage_deliveries','ky_heartbeat_outage_namespace','ky_heartbeat_outage_observations'];
const sender='monitor@alerts.businesscheckai.com',recipient='support@businesscheckai.com';
const result=(state,continueWatch=false)=>({state,continueWatch,paymentAllowed:false});
const integer=v=>Number.isSafeInteger(v)&&v>=0;
function confirmed(r,slot){return r?.success===true&&r.results?.length===1&&r.results[0]?.watch_slot===slot;}
const privateFailure=()=>result('outage_watch_unverified');
function deliveryState(body){
 const r=body?.result,lists=[r?.delivered,r?.queued,r?.permanent_bounces,r?.suppressed_recipients];
 if(body?.success!==true||!Array.isArray(body.errors)||body.errors.length||
  typeof r?.message_id!=='string'||!r.message_id||r.message_id.length>512||
  !lists.every(x=>Array.isArray(x)&&x.every(y=>y===recipient))||
  lists.reduce((n,x)=>n+x.length,0)!==1)return 'delivery_unverified';
 return lists[0].length?'provider_reported_delivered':lists[1].length?'queued_unverified':'delivery_failed';
}

// Called by the independently scheduled Cloudflare watch role, before its
// existing application watcher. Failure prevents recording a healthy watch.
// Claim the exact watch slot before external calls; never retry a claim,
// post, or ambiguous result. No customer DB or Stripe access.
export async function runKyHeartbeatOutageWatch({env,now,fetcher=fetch,inspect=inspectKyHeartbeatRunCoverage,clock=()=>Math.floor(Date.now()/1000)}={}){
 try{
  const db=env?.KY_OUTAGE_DB,start=Number(env?.KY_OUTAGE_BASELINE);
  if(env?.KY_OUTAGE_WATCH_ENABLED!=='true'||!db||!integer(now)||
   typeof env.KY_OUTAGE_BASELINE!=='string'||!/^\d{1,12}$/.test(env.KY_OUTAGE_BASELINE)||
   !integer(start)||start%3600!==0||!/^[a-f0-9]{40}$/.test(env.KY_OUTAGE_REVIEWED_MAIN_SHA??'')||
   !/^[a-f0-9]{32}$/.test(env.KY_OUTAGE_EMAIL_ACCOUNT??'')||
   !/^[A-Za-z0-9_-]{30,150}$/.test(env.KY_OUTAGE_EMAIL_TOKEN??''))return privateFailure();
  const slot=Math.floor(now/1800)*1800+1200;
  if(now<slot||now>=slot+300||slot<start+1200)return privateFailure();
  const schema=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'_cf_KV' ORDER BY name").all();
  if(schema?.success!==true||JSON.stringify(schema.results?.map(x=>x.name))!==JSON.stringify(tableNames))return privateFailure();
  const marker=await db.prepare('SELECT namespace FROM ky_heartbeat_outage_namespace').all();
  const baseline=await db.prepare('SELECT start_slot,singleton FROM ky_heartbeat_outage_baseline').all();
  if(marker?.success!==true||marker.results?.length!==1||marker.results[0].namespace!=='ky_heartbeat_outage_v1'||
   baseline?.success!==true||baseline.results?.length!==1||baseline.results[0].start_slot!==start||baseline.results[0].singleton!==1)return privateFailure();
  const claim=await db.prepare('INSERT INTO ky_heartbeat_outage_claims(watch_slot,claimed_at) VALUES(?,?) RETURNING watch_slot').bind(slot,now).run();
  if(!confirmed(claim,slot))return privateFailure();
  const report=await inspect({now,baseline:start,reviewedMainSha:env.KY_OUTAGE_REVIEWED_MAIN_SHA,fetcher});
  if(!states.has(report?.state))return privateFailure();
  const observedAt=clock();
  if(!integer(observedAt)||observedAt<now||observedAt>=slot+300)return privateFailure();
  const observation=await db.prepare('INSERT INTO ky_heartbeat_outage_observations(watch_slot,state,observed_at) VALUES(?,?,?) RETURNING watch_slot').bind(slot,report.state,observedAt).run();
  if(!confirmed(observation,slot))return privateFailure();
  if(report.state==='verified'||report.state==='before_first_expected_heartbeat')return result(report.state,true);
  // The already-persisted claim guarantees at-most-one attempt for this slot.
  let delivery='delivery_unverified';
  try{
   const response=await fetcher('https://api.cloudflare.com/client/v4/accounts/'+env.KY_OUTAGE_EMAIL_ACCOUNT+'/email/sending/send',{
    method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+env.KY_OUTAGE_EMAIL_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({from:sender,to:recipient,subject:'BusinessCheck AI — independent heartbeat review required',
     text:'An independently scheduled heartbeat coverage check requires review. Status: '+report.state+
       '. UTC watchdog interval: '+new Date(slot*1000).toISOString()+'. No customer or payment action is authorized.'}),
    signal:AbortSignal.timeout(8000)});
   if(response.status===200)delivery=deliveryState(await response.json());
   else if(response.status>=400&&response.status<500&&response.status!==408&&response.status!==429)delivery='delivery_failed';
  }catch{}
  const recordedAt=clock();
  if(!integer(recordedAt)||recordedAt<observedAt)return privateFailure();
  const recorded=await db.prepare('INSERT INTO ky_heartbeat_outage_deliveries(watch_slot,delivery,recorded_at) VALUES(?,?,?) RETURNING watch_slot').bind(slot,delivery,recordedAt).run();
  return confirmed(recorded,slot)?result(delivery):privateFailure();
 }catch{return privateFailure();}
}
