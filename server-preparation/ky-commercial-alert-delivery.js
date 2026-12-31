// Independent redacted notification transport. No payment APIs or credentials,
// no customer address input, no retry. A provider receipt is NOT human acknowledgement.
import {scanKyCommercialMonitor,formatKyMonitorAlert} from '../ky-commercial-monitor-core.js';
const sender='monitor@alerts.businesscheckai.com';
const recipient='support@businesscheckai.com';
const subject='BusinessCheck AI — commercial monitoring review required';
const failure=state=>({state,acknowledged:false,escalationRequired:true,paymentAllowed:false});
const result=state=>({state,acknowledged:false,escalationRequired:false,paymentAllowed:false});
const config=env=>env?.KY_ALERT_DELIVERY_ENABLED==='true'&&
 /^[a-f0-9]{32}$/.test(env.KY_ALERT_CF_ACCOUNT??'')&&
 typeof env.KY_ALERT_CF_TOKEN==='string'&&/^[A-Za-z0-9_-]{30,150}$/.test(env.KY_ALERT_CF_TOKEN)&&
 env.KY_ALERT_FROM===sender&&env.KY_ALERT_TO===recipient;
const list=(v)=>Array.isArray(v)&&v.every(x=>x===recipient);
function providerState(body){
 const r=body?.result;
 if(body?.success!==true||!Array.isArray(body.errors)||body.errors.length||
  !r||typeof r.message_id!=='string'||!r.message_id||r.message_id.length>512||
  ![r.delivered,r.queued,r.permanent_bounces,r.suppressed_recipients].every(list))return 'delivery_unverified';
 const counts=[r.delivered.length,r.queued.length,r.permanent_bounces.length,r.suppressed_recipients.length];
 if(counts.reduce((a,b)=>a+b,0)!==1)return 'delivery_unverified';
 if(counts[0])return 'provider_reported_delivered';
 if(counts[1])return 'queued_unverified';
 return 'delivery_failed';
}
// A caller must supply an independent durable claim/record mechanism before
// this can be scheduled. The isolated rehearsal uses a one-shot protected job.
// No caller-controlled alert text is accepted; readPage is the authorized scanner.
export async function deliverKyMonitorAlert({env,readPage,claim,record,fetcher=fetch,fictional=false,recordScan,intervalStart,maxPages=24}={}){
 if(!config(env)||typeof claim!=='function'||typeof record!=='function'||typeof readPage!=='function')return failure('delivery_disabled');
 if(intervalStart!==undefined&&(!Number.isSafeInteger(intervalStart)||intervalStart<0||intervalStart%3600!==0||fictional||typeof recordScan!=='function'))return failure('delivery_disabled');
 const scan=await scanKyCommercialMonitor(readPage,{maxPages});
 const summary=formatKyMonitorAlert(scan);
 const clean=summary.includes('\nSeverity: no review items reported\n');
 const coverage=clean?'clean':summary.includes('\nCoverage: completed scan (not a transactional snapshot)\n')?'review':'incomplete';
 if(recordScan!==undefined){try{if(typeof recordScan!=='function'||await recordScan(coverage)!==true)return failure('record_unverified');}catch{return failure('record_unverified');}}
 if(clean)return result('no_review_items');
 // Failed or partial coverage redacts all observations. Exactly one claimed
 // send; never retry an uncertain POST even if result recording fails.
 let claimed;
 try{claimed=await claim();}catch{return failure('claim_unverified');}
 if(claimed!==true)return failure('claim_unverified');
 let state='delivery_unverified';
 try{
  const response=await fetcher('https://api.cloudflare.com/client/v4/accounts/'+env.KY_ALERT_CF_ACCOUNT+'/email/sending/send',{
   method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+env.KY_ALERT_CF_TOKEN,'Content-Type':'application/json'},
   body:JSON.stringify({from:sender,to:recipient,subject:(fictional?'[FICTIONAL TEST] ':'')+subject,
    text:(fictional?'Fictional monitoring delivery rehearsal. No real customer or payment data.\n\n':'')+(intervalStart===undefined?'':'Operational scan interval (UTC): '+new Date(intervalStart*1000).toISOString()+' (slot '+intervalStart+')\n')+summary}),
   signal:AbortSignal.timeout(10000)
  });
  if(response.status===200)state=providerState(await response.json());
  else if(response.status>=400&&response.status<500&&response.status!==408&&response.status!==429)state='delivery_failed';
 }catch{}
 // Only safe bounded status is persisted. A missing journal write is a
 // failure even if the provider reported delivery. Never log raw responses.
 try{if(await record(state)!==true)return failure('record_unverified');}catch{return failure('record_unverified');}
 // Queued is not delivered. Delivered still needs separately evidenced human acknowledgement.
 return state==='provider_reported_delivered'?result(state):failure(state);
}
