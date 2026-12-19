import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
import {completeSatisfactionRefund} from './satisfaction-refunds.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const types=['refund.created','refund.updated'];
// Only reconcile a previously approved satisfaction refund. No refund is
// initiated here, and nonqualifying refunds must use individual review.
export async function readStripeSatisfactionRefund({event,db,secret,fetcher=fetch}){
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||!types.includes(event.type)||!valid(event.id,'evt_')||!Number.isSafeInteger(event.created)||event.data?.object?.status!=='succeeded')return null;
 const refundId=event.data.object.id;
 if(!valid(refundId,'re_'))return null;
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Stripe refund requires reconciliation');
  return r.json();
 }
 const refund=await get('refunds/'+refundId);
 if(refund?.id!==refundId||refund.object!=='refund'||refund.status!=='succeeded'||refund.currency!=='usd'||!valid(refund.payment_intent,'pi_')||!valid(refund.charge,'ch_')||!Number.isSafeInteger(refund.amount)||refund.amount<=0)return null;
 const record=await db.prepare("SELECT r.id,r.status,r.reason_category,r.workspace_id,ap.approved_at,i.customer_id,i.subscription_id,p.gross_minor,c.completed_at AS prior_completed_at FROM refund_reviews r JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id JOIN initial_subscription_activations i ON i.payment_id=r.provider_payment_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=r.workspace_id JOIN payment_ledger p ON p.provider_payment_id=i.payment_id AND p.workspace_id=r.workspace_id LEFT JOIN satisfaction_refund_completions c ON c.review_id=r.id WHERE r.provider_payment_id=?").bind(refund.payment_intent).first();
 if(!record||!['approved','completed'].includes(record.status)||record.reason_category!=='satisfaction'||refund.amount!==record.gross_minor||!valid(record.subscription_id,'sub_')||!valid(record.customer_id,'cus_')||!Number.isSafeInteger(refund.created)||refund.created<record.approved_at||event.created<refund.created)return null;
 const [pi,charge,sub]=await Promise.all([get('payment_intents/'+refund.payment_intent),get('charges/'+refund.charge),get('subscriptions/'+record.subscription_id)]);
 if(pi?.id!==refund.payment_intent||pi.object!=='payment_intent'||pi.livemode!==false||pi.status!=='succeeded'||pi.customer!==record.customer_id||pi.currency!=='usd'||pi.amount_received!==record.gross_minor||pi.latest_charge!==refund.charge)return null;
 if(charge?.id!==refund.charge||charge.object!=='charge'||charge.livemode!==false||charge.customer!==record.customer_id||charge.payment_intent!==pi.id||charge.currency!=='usd'||charge.amount_captured!==record.gross_minor||charge.refunded!==true||charge.amount_refunded!==record.gross_minor||charge.disputed!==false)return null;
 if(sub?.id!==record.subscription_id||sub.object!=='subscription'||sub.livemode!==false||sub.status!=='canceled'||sub.customer!==record.customer_id||sub.metadata?.workspace_id!==record.workspace_id||sub.metadata?.purpose!=='subscription')return null;
 return {eventId:event.id,refundId,paymentId:pi.id,customerId:record.customer_id,subscriptionId:record.subscription_id,workspaceId:record.workspace_id,currency:'USD',refundStatus:'succeeded',subscriptionStatus:'cancelled',refundedMinor:charge.amount_refunded,refundAmountMinor:refund.amount,completedAt:record.prior_completed_at??event.created};
}
export async function reconcileStripeSatisfactionRefund({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 if(!types.includes(event.type))return {applied:false,reason:'unsupported_event'};
 if(event.data?.object?.status!=='succeeded')return {applied:false,reason:'refund_not_completed'};
 const snapshot=await readStripeSatisfactionRefund({event,db,secret,fetcher});
 if(!snapshot)return {applied:false,reason:'reconciliation_required'};
 return completeSatisfactionRefund(db,{snapshot,now});
}
