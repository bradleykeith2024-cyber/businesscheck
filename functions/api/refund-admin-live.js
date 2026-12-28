import {liveBillingContext,liveBillingReply as reply,validBillingId as valid} from '../../server-preparation/live-billing-access.js';
import {liveRefundAdmin,refundExecutionRecord} from '../../server-preparation/live-refund-execution.js';
import {liveWebhookConfig} from '../../server-preparation/stripe-live-payment-reconciliation.js';

const rowsSQL=`SELECT q.review_id,q.workspace_id,q.account_id,q.category,q.requested_at,r.status,p.gross_minor,p.refunded_minor,p.currency,p.status AS payment_status,i.paid_at,a.amount_minor
 FROM customer_refund_requests q JOIN refund_reviews r ON r.id=q.review_id AND r.workspace_id=q.workspace_id AND r.provider_payment_id=q.payment_id
 JOIN payment_ledger p ON p.provider_payment_id=q.payment_id AND p.workspace_id=q.workspace_id
 JOIN initial_subscription_activations i ON i.payment_id=q.payment_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=q.workspace_id AND a.account_id=q.account_id
 WHERE substr(a.provider_session_id,1,8)='cs_live_'`;
const safeRow=r=>r&&valid(r.review_id)&&valid(r.workspace_id)&&Number.isSafeInteger(r.gross_minor)&&r.gross_minor>0&&r.currency==='USD'&&Number.isSafeInteger(r.requested_at)&&r.requested_at>=0;
const summary=r=>({reviewId:r.review_id,workspaceId:r.workspace_id,category:r.category,status:r.status,amountMinor:r.gross_minor,currency:'USD',requestedAt:r.requested_at});
const providerId=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
// No provider request or mutation. This exposes local review evidence only
// to the configured, authenticated platform-admin allowlist.
export async function onRequestGet({request,env}){
 try{
  const c=await liveBillingContext(env,request,'LIVE_REFUND_REQUESTS_ENABLED');if(c.error)return c.error;
  if(!liveRefundAdmin(env,c.account))return reply({error:'Forbidden.'},403);
  const params=new URL(request.url).searchParams;
  if([...params.keys()].some(k=>k!=='reviewId')||params.getAll('reviewId').length>1)return reply({error:'Invalid query.'},400);
  if(!params.has('reviewId')){
   const r=await c.db.prepare(rowsSQL+" ORDER BY CASE WHEN r.status='pending' THEN 0 WHEN r.status='approved' THEN 1 ELSE 2 END,q.requested_at DESC,q.review_id LIMIT 100").all();
   if(r?.success!==true||!Array.isArray(r.results)||!r.results.every(safeRow))throw Error('Review queue unavailable');
   return reply({reviews:r.results.map(summary)});
  }
  const reviewId=params.get('reviewId');if(!valid(reviewId))return reply({error:'Invalid review.'},400);
  const r=await c.db.prepare(rowsSQL+' AND q.review_id=?').bind(reviewId).first();
  if(!safeRow(r))return reply({error:'Review unavailable.'},404);
  const detail={...summary(r),ownRequest:r.account_id===c.account,canApprove:false,executionAvailable:false,executionState:'unavailable',providerReferences:null};
  if(detail.ownRequest)return reply({review:detail});
  detail.canApprove=r.status==='pending'&&r.category==='satisfaction'&&r.payment_status==='succeeded'&&r.refunded_minor===0&&r.gross_minor===r.amount_minor&&Number.isSafeInteger(r.paid_at)&&r.requested_at>=r.paid_at&&r.requested_at<=r.paid_at+1209600;
  if(r.status!=='approved'||r.category!=='satisfaction')return reply({review:detail});
  // A missing pending migration does not prevent an operator viewing the
  // queue; it prevents execution and withholds provider references.
  try{
   const prior=await c.db.prepare('SELECT state,payment_id,charge_id,provider_refund_id FROM live_refund_execution_attempts WHERE review_id=?').bind(reviewId).first();
   if(prior){
    if(!['reserved','submitted','uncertain'].includes(prior.state)||!providerId(prior.payment_id,'pi_')||!providerId(prior.charge_id,'ch_')||(prior.provider_refund_id!==null&&!providerId(prior.provider_refund_id,'re_')))throw Error('Invalid reservation details');
    detail.executionState=prior.state;
    detail.providerReferences={paymentId:prior.payment_id,chargeId:prior.charge_id,refundId:prior.provider_refund_id};
    return reply({review:detail});
   }
   const record=await refundExecutionRecord(c.db,reviewId,c.account);
   if(!record){detail.executionState='individual_review';return reply({review:detail});}
   if(env.LIVE_REFUND_EXECUTION_ENABLED==='true'&&env.LIVE_REFUND_EXECUTION_READY==='true'&&await liveWebhookConfig(request,env)){
    detail.executionState='local_candidate';detail.executionAvailable=true;
    detail.providerReferences={paymentId:record.payment_id,subscriptionId:record.subscription_id};
   }else detail.executionState='disabled';
  }catch{detail.executionAvailable=false;detail.executionState='unavailable';detail.providerReferences=null;}
  return reply({review:detail});
 }catch{return reply({error:'Refund review unavailable.'},503);}
}
