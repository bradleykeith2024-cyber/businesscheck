// Draft-only endpoint. Independent master gate, same-origin CSRF, authenticated
// platform operator allowlist and action-specific guards. Default is closed.
import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {liveBillingContext,liveBillingReply as reply,readBillingJson,validBillingId as local} from '../../server-preparation/live-billing-access.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {takeRateSlot} from '../../server-preparation/rate-limit.js';
import {executeHeldKyRenewal} from '../../server-preparation/stripe-live-ky-renewal-release.js';
import {executeApprovedKyTaxRefund} from '../../server-preparation/stripe-live-ky-refund-release.js';
import {completeLiveTaxRefund} from '../../server-preparation/stripe-live-tax-refund-completion.js';
import {inspectKyRenewalHolds} from '../../server-preparation/stripe-live-ky-hold-monitor.js';
import {inspectKyCommercialReleases} from '../../server-preparation/stripe-live-ky-release-monitor.js';
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
function allowed(env,flag,actor){
 try{const ops=JSON.parse(env[flag]??'null');return Array.isArray(ops)&&ops.length>=1&&ops.length<=10&&ops.every(local)&&new Set(ops).size===ops.length&&ops.includes(actor);}catch{return false;}
}
const exact=(b,keys)=>Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k));
const invalid=()=>reply({error:'Invalid request.'},400);
const unavailable=()=>reply({error:'Commercial operator unavailable or requires review.'},503);
export async function onRequestPost({request,env}){
 try{
  if(env.LIVE_KY_OPERATOR_API_ENABLED!=='true'||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||env.LIVE_TAX_MODE!=='stripe_automatic_exclusive')return unavailable();
  if(request.method!=='POST'||request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
  const c=await liveBillingContext(env,request,'LIVE_KY_OPERATOR_API_ENABLED');if(c.error)return c.error;
  if(!allowed(env,'LIVE_KY_OPERATOR_API_ACCOUNTS',c.account))return reply({error:'Forbidden.'},403);
  let b;try{b=await readBillingJson(request);}catch{return invalid();}
  const type=b.action;
  let action,phase,flag;
  if(type==='renewal-finalize'||type==='renewal-charge'){
   if(!exact(b,['action','subscriptionId','invoiceId','confirmation'])||!id(b.subscriptionId,'sub_')||!id(b.invoiceId,'in_')||b.confirmation!==(type==='renewal-finalize'?'FINALIZE HELD RENEWAL':'CHARGE HELD RENEWAL'))return invalid();
   phase=type==='renewal-finalize'?'finalize':'charge';flag='LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS';action='renewal';
  }else if(type==='refund-cancel'||type==='refund-submit'){
   if(!exact(b,['action','reviewId','confirmation'])||!local(b.reviewId)||b.confirmation!==(type==='refund-cancel'?'CANCEL APPROVED SUBSCRIPTION':'REFUND EXACT GROSS'))return invalid();
   phase=type==='refund-cancel'?'cancel':'refund';flag='LIVE_KY_REFUND_EXECUTION_OPERATORS';action='refund';
  }else if(type==='refund-complete'){
   if(!exact(b,['action','reviewId','confirmation'])||!local(b.reviewId)||b.confirmation!=='RECONCILE REVIEWED TAX REFUND')return invalid();
   flag='LIVE_TAX_REFUND_OPERATOR_ACCOUNTS';action='completion';
  }else if(type==='monitor'){
   if(!exact(b,['action','kind','cursor','limit'])||!['hold','renewal','refund','observation'].includes(b.kind)||!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>(b.kind==='hold'?10:50)||(b.cursor!==''&&!(b.kind==='renewal'?id(b.cursor,'in_'):local(b.cursor))))return invalid();
   if(env.LIVE_KY_RELEASE_MONITOR_ENABLED!=='true'||(b.kind==='hold'&&env.LIVE_KY_HOLD_MONITOR_ENABLED!=='true'))return unavailable();
   flag='LIVE_KY_MONITOR_OPERATOR_ACCOUNTS';action='monitor';
  }else return invalid();
  if(!allowed(env,flag,c.account))return reply({error:'Forbidden.'},403);
  // Reserve only a server-selected scoped rate slot, after validation and auth.
  const rate=await takeRateSlot(c.db,'ky-commercial-operator:'+c.account+':'+action,c.now,300,action==='monitor'?30:8);
  if(!rate.allowed)return reply({error:'Please wait before trying again.'},429);
  if(await authenticatedAccount(c.db,request,Math.floor(Date.now()/1000))!==c.account||!allowed(env,'LIVE_KY_OPERATOR_API_ACCOUNTS',c.account)||!allowed(env,flag,c.account)||env.LIVE_KY_OPERATOR_API_ENABLED!=='true')return reply({error:'Unauthorized.'},401);
  if(action==='monitor'){
   if(b.kind==='hold'){
    const r=await inspectKyRenewalHolds({env,request,cursor:b.cursor,limit:b.limit,operation:'operator'});
    return Array.isArray(r.issues)?reply(r):unavailable();
   }
   const r=await inspectKyCommercialReleases({db:c.db,kind:b.kind,cursor:b.cursor,limit:b.limit,now:Math.floor(Date.now()/1000)});
   return Array.isArray(r.items)?reply(r):unavailable();
  }
  const result=action==='renewal'?await executeHeldKyRenewal({env,request,subscriptionId:b.subscriptionId,invoiceId:b.invoiceId,phase,confirmation:b.confirmation}):
   action==='refund'?await executeApprovedKyTaxRefund({env,request,reviewId:b.reviewId,phase,confirmation:b.confirmation}):await completeLiveTaxRefund({env,request,reviewId:b.reviewId});
  if(action==='completion')return result.completed?reply({completed:true,alreadyCompleted:result.alreadyCompleted,refundSent:false}):unavailable();
  if(result.advanced)return reply(result);
  return unavailable();
 }catch{return unavailable();}
}
