import {liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {verifiedLiveCharge} from './stripe-live-risk.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {validBillingId} from './live-billing-access.js';
const id=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
export function liveRefundAdmin(env,account){
 if(env.LIVE_REFUND_ADMIN_ENABLED!=='true'||!validBillingId(account))return false;
 try{const a=JSON.parse(env.LIVE_REFUND_ADMIN_ACCOUNTS??'null');return Array.isArray(a)&&a.length>0&&a.length<=10&&a.every(validBillingId)&&a.includes(account);}catch{return false;}
}
// A local approved initial purchase only. Refunds involving a renewal,
// dispute, partial or prior refund remain individually reviewed.
export async function refundExecutionRecord(db,reviewId,actor){
 const r=await db.prepare(`SELECT q.review_id,q.payment_id,q.account_id,i.customer_id,i.subscription_id,i.paid_at,i.period_end,a.id AS attempt_id,p.gross_minor
 FROM customer_refund_requests q JOIN refund_reviews r ON r.id=q.review_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id
 JOIN initial_subscription_activations i ON i.payment_id=q.payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=q.workspace_id
 JOIN payment_ledger p ON p.provider_payment_id=q.payment_id AND p.workspace_id=q.workspace_id
 JOIN billing_accounts b ON b.workspace_id=q.workspace_id
 WHERE q.review_id=? AND q.account_id<>? AND q.account_id=a.account_id AND q.category='satisfaction' AND r.reason_category='satisfaction'
 AND r.provider_payment_id=q.payment_id AND r.workspace_id=q.workspace_id AND r.status='approved' AND ap.requested_at=q.requested_at
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_live_' AND a.amount_minor=p.gross_minor
 AND p.purpose='subscription' AND p.currency='USD' AND p.status='succeeded' AND p.refunded_minor=0
 AND b.provider_subscription_id=i.subscription_id AND b.provider_customer_id=i.customer_id AND b.period_end=i.period_end AND b.plan_key=a.plan_key
 AND b.status IN ('active','cancelled')
 AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=i.subscription_id)
 AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations o WHERE o.payment_id=q.payment_id)
 AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=q.payment_id)`).bind(reviewId,actor).first();
 if(!r||r.review_id!==reviewId||!id(r.payment_id,'pi_')||!id(r.customer_id,'cus_')||!id(r.subscription_id,'sub_')||!validBillingId(r.attempt_id)||!Number.isSafeInteger(r.gross_minor)||r.gross_minor<=0)return null;
 return r;
}
export async function prepareApprovedLiveRefund({cfg,record,now,fetcher=fetch}){
 const get=await liveStripeReader({...cfg,fetcher});
 const pi=await get('payment_intents/'+record.payment_id);
 if(pi?.id!==record.payment_id||pi.object!=='payment_intent'||pi.livemode!==true||!id(pi.latest_charge,'ch_'))return null;
 const verified=await verifiedLiveCharge({db:cfg.db,get,chargeId:pi.latest_charge,paymentId:record.payment_id});
 const c=verified?.charge,p=verified?.payment;
 if(!c||p.gross_minor!==record.gross_minor||p.customer_id!==record.customer_id||p.subscription_id!==record.subscription_id||c.amount_refunded!==0||c.refunded!==false||c.disputed!==false||c.payment_method_details?.type!=='card')return null;
 // Do not cancel via this route. An authorized operator must first verify
 // cancellation at Stripe; the webhook alone records final local entitlement.
 const sub=await get('subscriptions/'+record.subscription_id);
 if(sub?.object!=='subscription'||sub.id!==record.subscription_id||sub.livemode!==true||sub.customer!==record.customer_id||sub.status!=='canceled'||sub.metadata?.checkout_id!==record.attempt_id||sub.metadata?.purpose!=='subscription'||!Number.isSafeInteger(sub.ended_at)||sub.ended_at<record.paid_at||sub.ended_at>now)return null;
 return {chargeId:c.id};
}
export async function reserveApprovedLiveRefund(db,{record,chargeId,actor,now}){
 const r=await db.prepare("INSERT INTO live_refund_execution_attempts(review_id,payment_id,charge_id,amount_minor,executed_by,reserved_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING review_id,payment_id,charge_id").bind(record.review_id,record.payment_id,chargeId,record.gross_minor,actor,now,now).run();
 return confirmedBillingWrite(r,{review_id:record.review_id,payment_id:record.payment_id,charge_id:chargeId});
}
export async function recordLiveRefundOutcome(db,{reviewId,state,refundId=null,now}){
 const r=await db.prepare("UPDATE live_refund_execution_attempts SET state=?,provider_refund_id=?,updated_at=? WHERE review_id=? AND state='reserved' RETURNING review_id,state").bind(state,refundId,now,reviewId).run();
 return confirmedBillingWrite(r,{review_id:reviewId,state});
}
export async function submitApprovedLiveRefund({cfg,record,chargeId,fetcher=fetch}){
 const body=new URLSearchParams({charge:chargeId,amount:String(record.gross_minor),reason:'requested_by_customer'});
 const response=await fetcher('https://api.stripe.com/v1/refunds',{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+cfg.secret,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'businesscheck/refund/'+record.review_id},body:body.toString(),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Refund requires reconciliation');
 const x=await response.json();
 if(x?.object!=='refund'||x.livemode===false||!id(x.id,'re_')||x.charge!==chargeId||x.payment_intent!==record.payment_id||x.amount!==record.gross_minor||x.currency!=='usd'||!['pending','requires_action','succeeded'].includes(x.status))throw Error('Refund requires reconciliation');
 return x.id;
}
