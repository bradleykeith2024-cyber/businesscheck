import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {liveBillingContext,liveBillingReply as reply,readBillingJson,validBillingId} from '../../server-preparation/live-billing-access.js';
import {liveWebhookConfig} from '../../server-preparation/stripe-live-payment-reconciliation.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {liveRefundAdmin,refundExecutionRecord,prepareApprovedLiveRefund,reserveApprovedLiveRefund,recordLiveRefundOutcome,submitApprovedLiveRefund} from '../../server-preparation/live-refund-execution.js';
import {takeRateSlot} from '../../server-preparation/rate-limit.js';
const now=()=>Math.floor(Date.now()/1000);
export async function onRequestPost({request,env}){
 try{
  if(env.LIVE_REFUND_EXECUTION_READY!=='true'||env.LIVE_REFUND_REQUESTS_ENABLED!=='true')return reply({error:'Refund execution unavailable.'},503);
  const c=await liveBillingContext(env,request,'LIVE_REFUND_EXECUTION_ENABLED');if(c.error)return c.error;
  if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
  if(!liveRefundAdmin(env,c.account))return reply({error:'Forbidden.'},403);
  let body;try{body=await readBillingJson(request);}catch{return reply({error:'Invalid request.'},400);}
  if(!validBillingId(body.reviewId)||body.confirmation!=='SEND FULL REFUND'||Object.keys(body).some(k=>!['reviewId','confirmation'].includes(k)))return reply({error:'Invalid request.'},400);
  const cfg=await liveWebhookConfig(request,env);if(!cfg)return reply({error:'Refund execution unavailable.'},503);
  const prior=await c.db.prepare('SELECT review_id FROM live_refund_execution_attempts WHERE review_id=?').bind(body.reviewId).first();
  if(prior)return reply({error:'Refund already reserved; review reconciliation.'},409);
  const record=await refundExecutionRecord(c.db,body.reviewId,c.account);if(!record)return reply({error:'Individual review required.'},409);
  const rate=await takeRateSlot(c.db,'live-refund-execution:'+c.account,now(),300,5);if(!rate.allowed)return reply({error:'Please wait before trying again.'},429);
  const ready=await prepareApprovedLiveRefund({cfg,record,now:now()});
  if(!ready)return reply({error:'Verified cancellation and untouched card payment required.'},409);
  if(await authenticatedAccount(c.db,request,now())!==c.account||!liveRefundAdmin(env,c.account))return reply({error:'Unauthorized.'},401);
  if(!await reserveApprovedLiveRefund(c.db,{record,chargeId:ready.chargeId,actor:c.account,now:now()}))return reply({error:'Refund already reserved or requires reconciliation.'},409);
  const outcome=(state,refundId=null)=>recordLiveRefundOutcome(c.db,{reviewId:body.reviewId,state,refundId,now:now()});
  try{
   // Once reserved, a local failure or ambiguous provider response blocks
   // repeated execution. Never release a reservation on an error or timeout.
   const latest=await refundExecutionRecord(c.db,body.reviewId,c.account);
   if(await authenticatedAccount(c.db,request,now())!==c.account||!latest||JSON.stringify(latest)!==JSON.stringify(record))throw Error('Approval changed');
   const refundId=await submitApprovedLiveRefund({cfg,record,chargeId:ready.chargeId});
   if(!await outcome('submitted',refundId))throw Error('Outcome write unavailable');
   return reply({submitted:true,refundConfirmed:false});
  }catch{
   try{await outcome('uncertain');}catch{}
   return reply({error:'Refund requires reconciliation; do not retry.'},503);
  }
 }catch{return reply({error:'Refund execution unavailable or requires reconciliation.'},503);}
}
