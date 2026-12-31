// Default-closed orchestration. Independent scan-only, watch-only, heartbeat-only and
// human-acknowledgement authorization. No recovery/payment mutation imports.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {liveBillingContext,liveBillingReply as reply,readBillingJson,validBillingId} from './live-billing-access.js';
import {authenticatedAccount} from './sessions.js';
import {inspectKyRenewalHolds} from './stripe-live-ky-hold-monitor.js';
import {inspectKyCommercialReleases} from './stripe-live-ky-release-monitor.js';
import {deliverKyMonitorAlert} from './ky-commercial-alert-delivery.js';
import {openKyMonitorJournal} from './ky-monitor-journal.js';
const unavailable=()=>reply({error:'Monitoring unavailable.',paymentAllowed:false},503);
const deny=()=>reply({error:'Unauthorized.',paymentAllowed:false},401);
const clock=()=>Math.floor(Date.now()/1000);
const exact=(b,keys)=>Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k));
const digest=/^[a-f0-9]{64}$/;
async function authorized(request,expected,digests){
 const input=request.headers.get('Authorization')??'';
 if(request.headers.has('Cookie')||!digest.test(expected??'')||digests.some(d=>!digest.test(d??''))||new Set(digests).size!==digests.length||!/^Bearer [a-f0-9]{64}$/.test(input))return false;
 const raw=new TextEncoder().encode(input.slice(7));
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
 const actual=Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('');
 let difference=0;for(let i=0;i<64;i++)difference|=actual.charCodeAt(i)^expected.charCodeAt(i);
 return difference===0;
}
const allow=(env,actor,setting='KY_MONITOR_ACK_ACCOUNTS')=>{
 try{const ids=JSON.parse(env[setting]??'null');return Array.isArray(ids)&&ids.length>=1&&ids.length<=10&&ids.every(validBillingId)&&new Set(ids).size===ids.length&&ids.includes(actor);}catch{return false;}
};
export async function scheduledKyMonitor({request,env,now=clock,fetcher=fetch,holdReader=inspectKyRenewalHolds,releaseReader=inspectKyCommercialReleases}){
 try{
  if(request.method!=='POST'||new URL(request.url).origin!==PUBLIC_ORIGIN||env.KY_MONITOR_AUTOMATION_ENABLED!=='true'||env.LIVE_TAX_MODE!=='stripe_automatic_exclusive'||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only')return unavailable();
  let b;try{b=await readBillingJson(request);}catch{return deny();}
  if(!exact(b,['action'])||!['scan','watch','heartbeat'].includes(b.action))return deny();
  const watch=b.action==='watch',heartbeat=b.action==='heartbeat';
  if(heartbeat?env.KY_MONITOR_HEARTBEAT_ENABLED!=='true':watch?env.KY_MONITOR_WATCH_ENABLED!=='true':env.KY_MONITOR_SCHEDULE_ENABLED!=='true'||env.LIVE_KY_SCHEDULED_SCAN_ENABLED!=='true'||env.LIVE_KY_SCHEDULED_HOLD_READ_ENABLED!=='true')return unavailable();
  const digests=[env.KY_MONITOR_SCAN_TOKEN_DIGEST,env.KY_MONITOR_WATCH_TOKEN_DIGEST,env.KY_MONITOR_HEARTBEAT_TOKEN_DIGEST];
  if(!await authorized(request,digests[heartbeat?2:watch?1:0],digests))return deny();
  const journal=await openKyMonitorJournal(env.KY_MONITOR_DB,env.DB);
  const start=env.KY_MONITOR_WATCH_START_SLOT;
  if(typeof start!=='string'||!/^[0-9]{1,12}$/.test(start))return unavailable();
  await journal.baseline(Number(start));
  if(watch||heartbeat){
   const result=heartbeat?await journal.heartbeat(now(),Number(start)):await journal.watch(now(),Number(start));
   return reply(result,(heartbeat?['watch_coverage_verified','watch_coverage_reviewed'].includes(result.state):result.state==='healthy')?200:503);
  }
  // The clock determines the interval; input cannot target another slot.
  // A stale/ambiguous claim is deliberately not retried by another request.
  const started=now();
  if(!Number.isSafeInteger(started)||started<0||started%3600>=900)return reply({state:'scan_window_missed',paymentAllowed:false},503);
  const slot=await journal.claim(started);
  if(slot===null)return reply({state:'slot_already_claimed',paymentAllowed:false},409);
  let reads=0;
  const limitedRead=async(url,options)=>{
   if(options?.method!=='GET'||++reads>20)throw Error('Monitor read budget reached');
   return fetcher(url,options);
  };
  const result=await deliverKyMonitorAlert({env,intervalStart:slot,maxPages:8,
   readPage:({kind,cursor,limit})=>kind==='hold'?holdReader({env,request,cursor,limit,operation:'scheduled',fetcher:limitedRead}):releaseReader({db:env.DB,kind,cursor,limit,now:now()}),
   recordScan:coverage=>journal.scan(slot,coverage,now()),
   claim:()=>journal.sendClaim(slot,now()),
   record:state=>journal.record(slot,state,now()),
   fetcher
  });
  return reply({state:result.state,acknowledged:false,paymentAllowed:false},result.state==='no_review_items'||result.state==='provider_reported_delivered'?200:503);
 }catch{return unavailable();}
}
export async function acknowledgeKyMonitor({request,env,now=clock}){
 try{
  if(request.method!=='POST'||request.headers.get('Origin')!==PUBLIC_ORIGIN||new URL(request.url).origin!==PUBLIC_ORIGIN||
   env.KY_MONITOR_ACK_ENABLED!=='true'||request.headers.has('Authorization'))return unavailable();
  const context=await liveBillingContext(env,request,'KY_MONITOR_ACK_ENABLED');
  if(context.error||!allow(env,context.account))return deny();
  let b;try{b=await readBillingJson(request);}catch{return deny();}
  if(!exact(b,['slot','confirmation'])||!Number.isSafeInteger(b.slot)||b.slot<0||b.slot%3600!==0||b.confirmation!=='I RECEIVED THE INTERNAL MONITOR ALERT')return deny();
  const journal=await openKyMonitorJournal(env.KY_MONITOR_DB,context.db);
  if(await authenticatedAccount(context.db,request,now())!==context.account||!allow(env,context.account))return deny();
  const acknowledged=await journal.acknowledge(b.slot,context.account,now());
  return reply({acknowledged,paymentAllowed:false},acknowledged?200:409);
 }catch{return unavailable();}
}

export async function reviewKyMonitorException({request,env,now=clock}){
 try{
  if(request.method!=='POST'||request.headers.get('Origin')!==PUBLIC_ORIGIN||new URL(request.url).origin!==PUBLIC_ORIGIN||
   env.KY_MONITOR_REVIEW_ENABLED!=='true'||request.headers.has('Authorization'))return unavailable();
  const context=await liveBillingContext(env,request,'KY_MONITOR_REVIEW_ENABLED');
  if(context.error||!allow(env,context.account,'KY_MONITOR_REVIEW_ACCOUNTS'))return deny();
  let b;try{b=await readBillingJson(request);}catch{return deny();}
  if(!exact(b,['kind','slot','evidenceSlot','evidenceWatchSlot','confirmation'])||
   b.confirmation!==(b.kind==='unconfirmed_delivery'?'I INDEPENDENTLY REVIEWED PROVIDER AND MAILBOX EVIDENCE; NO RECEIPT OR PAYMENT ACTION IS AUTHORIZED':'I REVIEWED THE MONITORING EXCEPTION AND NO PAYMENT ACTION IS AUTHORIZED'))return deny();
  const start=env.KY_MONITOR_WATCH_START_SLOT;
  if(typeof start!=='string'||!/^[0-9]{1,12}$/.test(start))return unavailable();
  const journal=await openKyMonitorJournal(env.KY_MONITOR_DB,context.db);
  if(await authenticatedAccount(context.db,request,now())!==context.account||!allow(env,context.account,'KY_MONITOR_REVIEW_ACCOUNTS'))return deny();
  const reviewed=await journal.review(b.kind,b.slot,b.evidenceSlot,b.evidenceWatchSlot,context.account,now(),Number(start));
  return reply({reviewed,paymentAllowed:false},reviewed?200:409);
 }catch{return unavailable();}
}
