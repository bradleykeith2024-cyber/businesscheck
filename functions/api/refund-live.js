import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {liveBillingContext,liveBillingReply as reply,readBillingJson,validBillingId as valid} from '../../server-preparation/live-billing-access.js';
import {confirmedBillingWrite} from '../../server-preparation/billing-write-confirmation.js';
import {approveSatisfactionRefund} from '../../server-preparation/satisfaction-refunds.js';

function admin(env,account){
 if(env.LIVE_REFUND_ADMIN_ENABLED!=='true'||!valid(account))return false;
 try{const a=JSON.parse(env.LIVE_REFUND_ADMIN_ACCOUNTS??'null');return Array.isArray(a)&&a.length>0&&a.length<=10&&a.every(valid)&&a.includes(account);}catch{return false;}
}
export async function onRequestGet({request,env}){
 try{
  const c=await liveBillingContext(env,request,'LIVE_REFUND_REQUESTS_ENABLED');if(c.error)return c.error;
  const p=new URL(request.url).searchParams;
  if(p.get('admin')==='true'){
   if(!admin(env,c.account))return reply({error:'Forbidden.'},403);
   const r=await c.db.prepare(`SELECT q.review_id,q.workspace_id,q.category,q.requested_at,r.status,p.gross_minor,p.currency FROM customer_refund_requests q JOIN refund_reviews r ON r.id=q.review_id JOIN payment_ledger p ON p.provider_payment_id=q.payment_id JOIN initial_subscription_activations i ON i.payment_id=q.payment_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=q.workspace_id WHERE r.status IN ('pending','approved') AND substr(a.provider_session_id,1,8)='cs_live_' ORDER BY q.requested_at LIMIT 100`).bind().all();
   if(!r.success||!Array.isArray(r.results))throw Error('Query failed');
   return reply({reviews:r.results});
  }
  const workspace=p.get('workspace');if(!valid(workspace))return reply({error:'Invalid workspace.'},400);
  const membership=await c.db.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner'").bind(workspace,c.account).first();
  if(membership?.role!=='owner')return reply({error:'Not found.'},404);
  const r=await c.db.prepare(`SELECT a.id AS purchaseId,a.amount_minor AS amountMinor,i.paid_at AS paidAt,q.review_id AS reviewId,r.status AS reviewStatus,CASE WHEN q.review_id IS NULL AND p.status='succeeded' AND p.refunded_minor=0 AND b.provider_subscription_id=i.subscription_id AND b.period_end=i.period_end AND b.status='active' AND ? BETWEEN i.paid_at AND i.paid_at+1209600 THEN 1 ELSE 0 END AS eligible FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id JOIN payment_ledger p ON p.provider_payment_id=i.payment_id LEFT JOIN billing_accounts b ON b.workspace_id=a.workspace_id LEFT JOIN customer_refund_requests q ON q.payment_id=i.payment_id LEFT JOIN refund_reviews r ON r.id=q.review_id WHERE a.workspace_id=? AND a.account_id=? AND substr(a.provider_session_id,1,8)='cs_live_' ORDER BY i.paid_at DESC LIMIT 50`).bind(c.now,workspace,c.account).all();
  if(!r.success||!Array.isArray(r.results))throw Error('Query failed');
  return reply({purchases:r.results.map(({eligible,...p})=>({...p,eligible:eligible===1}))});
 }catch{return reply({error:'Refund service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 try{
  const c=await liveBillingContext(env,request,'LIVE_REFUND_REQUESTS_ENABLED');if(c.error)return c.error;
  if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
  let b;try{b=await readBillingJson(request);}catch{return reply({error:'Invalid request.'},400);}
  if(b.action==='approve'){
   if(!admin(env,c.account))return reply({error:'Forbidden.'},403);
   if(!valid(b.reviewId)||Object.keys(b).some(k=>!['action','reviewId'].includes(k)))return reply({error:'Invalid review.'},400);
   const row=await c.db.prepare(`SELECT q.requested_at,q.account_id,q.category FROM customer_refund_requests q JOIN initial_subscription_activations i ON i.payment_id=q.payment_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=q.workspace_id WHERE q.review_id=? AND substr(a.provider_session_id,1,8)='cs_live_'`).bind(b.reviewId).first();
   if(!row||row.account_id===c.account||row.category!=='satisfaction')return reply({error:'Individual review required.'},409);
   try{await approveSatisfactionRefund(c.db,{reviewId:b.reviewId,actor:c.account,requestedAt:row.requested_at,now:c.now});}catch{return reply({error:'Review unavailable or already processed.'},409);}
   return reply({approved:true,refundSent:false});
  }
  // Satisfaction is the default; no justification, explanation or feedback
  // required. Other billing concerns remain individually reviewable.
  const category=b.category??'satisfaction';
  if(b.action!=='request'||!valid(b.workspace)||!valid(b.purchaseId)||!['satisfaction','billing_error','legal','other'].includes(category)||Object.keys(b).some(k=>!['action','workspace','purchaseId','category'].includes(k)))return reply({error:'Invalid request.'},400);
  const reviewId=crypto.randomUUID();let r;
  try{
   r=await c.db.prepare(`INSERT INTO customer_refund_requests(review_id,workspace_id,account_id,payment_id,category,requested_at) SELECT ?,a.workspace_id,a.account_id,i.payment_id,?,? FROM checkout_attempts a JOIN initial_subscription_activations i ON i.attempt_id=a.id WHERE a.id=? AND a.workspace_id=? AND a.account_id=? AND substr(a.provider_session_id,1,8)='cs_live_' AND EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=a.workspace_id AND m.account_id=a.account_id AND m.role='owner') RETURNING review_id,workspace_id,account_id`).bind(reviewId,category,c.now,b.purchaseId,b.workspace,c.account).run();
  }catch{return reply({error:'Request requires individual review or already exists. Contact support@businesscheckai.com.'},409);}
  if(r?.success===true&&Array.isArray(r.results)&&r.results.length===0)return reply({error:'Purchase unavailable.'},404);
  if(!confirmedBillingWrite(r,{review_id:reviewId,workspace_id:b.workspace,account_id:c.account}))return reply({error:'Refund request could not be confirmed. Refresh and review.'},503);
  return reply({reviewId,status:'pending',refundSent:false},201);
 }catch{return reply({error:'Refund service unavailable.'},503);}
}
