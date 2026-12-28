import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {completeSatisfactionRefund} from './satisfaction-refunds.js';

const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const obj=(o,id,type)=>o?.id===id&&o.object===type&&o.livemode===true;
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const refunds=new Set(['refund.created','refund.updated','refund.failed']);
const disputes=new Set(['charge.dispute.created','charge.dispute.updated','charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated']);
const refundStatuses=new Set(['pending','requires_action','succeeded','failed','canceled']);
const disputeStatuses=new Set(['warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','prevented']);
export const liveRiskEventTypes=Object.freeze([...refunds,...disputes,'charge.refunded','radar.early_fraud_warning.created','radar.early_fraud_warning.updated']);
const fail=reason=>({applied:false,reason});

// Ownership is established through the verified payment intent and original
// live Checkout session, for initial or renewal receipts. No event metadata
// is used to choose a workspace or purchaser.
export async function liveLedgerPayment(db,paymentId){
 if(!valid(paymentId,'pi_'))return null;
 const r=await db.prepare(`SELECT p.provider_payment_id,p.workspace_id,p.gross_minor,p.refunded_minor,p.currency,p.status,
 i.customer_id,i.subscription_id,a.provider_session_id
 FROM payment_ledger p JOIN initial_subscription_activations i ON i.payment_id=p.provider_payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=p.workspace_id
 WHERE p.provider_payment_id=? AND p.purpose='subscription'
 UNION ALL
 SELECT p.provider_payment_id,p.workspace_id,p.gross_minor,p.refunded_minor,p.currency,p.status,
 r.customer_id,r.subscription_id,a.provider_session_id
 FROM payment_ledger p JOIN subscription_renewals r ON r.payment_id=p.provider_payment_id AND r.workspace_id=p.workspace_id
 JOIN initial_subscription_activations i ON i.subscription_id=r.subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=p.workspace_id
 WHERE p.provider_payment_id=? AND p.purpose='subscription'`).bind(paymentId,paymentId).all();
 if(!r?.success||r.results?.length!==1)return null;
 const p=r.results[0];
 if(p.provider_payment_id!==paymentId||p.currency!=='USD'||!['succeeded','disputed'].includes(p.status)||!integer(p.gross_minor)||p.gross_minor<=0||!integer(p.refunded_minor)||p.refunded_minor>p.gross_minor||!valid(p.provider_session_id,'cs_live_')||!valid(p.customer_id,'cus_')||!valid(p.subscription_id,'sub_'))return null;
 return p;
}

export async function verifiedLiveCharge({db,get,chargeId,paymentId=null}){
 if(!valid(chargeId,'ch_'))return null;
 const c=await get('charges/'+chargeId);
 if(!obj(c,chargeId,'charge')||!valid(c.payment_intent,'pi_')||(paymentId!=null&&c.payment_intent!==paymentId)||c.currency!=='usd'||c.paid!==true||c.captured!==true||!integer(c.amount_refunded))return null;
 const p=await liveLedgerPayment(db,c.payment_intent);
 if(!p||c.customer!==p.customer_id||c.amount!==p.gross_minor||c.amount_captured!==p.gross_minor||c.amount_refunded>p.gross_minor)return null;
 const pi=await get('payment_intents/'+c.payment_intent);
 if(!obj(pi,c.payment_intent,'payment_intent')||pi.status!=='succeeded'||pi.latest_charge!==chargeId||pi.customer!==p.customer_id||pi.amount_received!==p.gross_minor||pi.currency!=='usd')return null;
 return {charge:c,payment:p};
}

// Refunds may omit livemode in their API representation; the authenticated
// live account, exact live Charge and PaymentIntent establish their mode.
export async function readLiveRisk({db,event,get,now}){
 if(event?.livemode!==true||!liveRiskEventTypes.includes(event.type)||!valid(event.id,'evt_')||!integer(event.created)||event.created>now)return null;
 const id=event.data?.object?.id;
 let kind,status,amount,chargeId,paymentId,refund=null;
 if(refunds.has(event.type)){
  if(!valid(id,'re_'))return null;
  refund=await get('refunds/'+id);
  if(refund?.id!==id||refund.object!=='refund'||refund.livemode===false||refund.currency!=='usd'||!refundStatuses.has(refund.status)||!integer(refund.amount)||refund.amount<=0||!valid(refund.charge,'ch_')||!valid(refund.payment_intent,'pi_')||!integer(refund.created)||refund.created>event.created)return null;
  kind='refund';status=refund.status;amount=refund.amount;chargeId=refund.charge;paymentId=refund.payment_intent;
 }else if(disputes.has(event.type)){
  if(!valid(id,'du_'))return null;
  const d=await get('disputes/'+id);
  if(!obj(d,id,'dispute')||d.currency!=='usd'||!disputeStatuses.has(d.status)||!integer(d.amount)||d.amount<=0||!valid(d.charge,'ch_')||!valid(d.payment_intent,'pi_')||!integer(d.created)||d.created>event.created)return null;
  kind='dispute';status=d.status;amount=d.amount;chargeId=d.charge;paymentId=d.payment_intent;
 }else if(event.type==='charge.refunded'){
  if(!valid(id,'ch_'))return null;
  kind='charge_refund';status='observed';chargeId=id;
 }else{
  if(!valid(id,'issfr_'))return null;
  const w=await get('radar/early_fraud_warnings/'+id);
  if(!obj(w,id,'radar.early_fraud_warning')||typeof w.actionable!=='boolean'||!valid(w.charge,'ch_')||!integer(w.created)||w.created>event.created||w.payment_intent!=null&&!valid(w.payment_intent,'pi_'))return null;
  kind='fraud_warning';status=w.actionable?'actionable':'not_actionable';chargeId=w.charge;paymentId=w.payment_intent??null;
 }
 const verified=await verifiedLiveCharge({db,get,chargeId,paymentId});
 if(!verified)return null;
 const {charge,payment}=verified;
 if(kind==='charge_refund')amount=charge.amount_refunded;
 if(kind==='fraud_warning')amount=payment.gross_minor;
 if(!integer(amount)||amount<=0||amount>payment.gross_minor||(kind==='refund'&&status==='succeeded'&&charge.amount_refunded<amount))return null;
 return {eventId:event.id,objectId:id,kind,status,amount,chargeId,paymentId:payment.provider_payment_id,refundedMinor:charge.amount_refunded,eventAt:event.created,observedAt:now,payment,refund};
}

async function qualifiedRefund({db,s,get,now}){
 if(s.kind!=='refund'||s.status!=='succeeded'||s.amount!==s.payment.gross_minor||s.refundedMinor!==s.payment.gross_minor)return null;
 // A completed or previously approved satisfaction request has its own
 // atomic full-refund workflow. Other refunds remain individual reviews;
 // neither a correction nor a fraud warning triggers a cooldown or ban.
 const r=await db.prepare(`SELECT r.id,r.status,r.reason_category,ap.approved_at,c.completed_at AS prior_completed_at
 FROM refund_reviews r JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id
 JOIN initial_subscription_activations i ON i.payment_id=r.provider_payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=r.workspace_id
 LEFT JOIN satisfaction_refund_completions c ON c.review_id=r.id
 WHERE r.provider_payment_id=? AND r.workspace_id=?`).bind(s.paymentId,s.payment.workspace_id).first();
 if(!r||r.reason_category!=='satisfaction'||!['approved','completed'].includes(r.status))return null;
 if(!integer(r.approved_at)||s.refund.created<r.approved_at)return fail('reconciliation_required');
 const sub=await get('subscriptions/'+s.payment.subscription_id);
 const charge=await get('charges/'+s.chargeId);
 if(!obj(sub,s.payment.subscription_id,'subscription')||sub.status!=='canceled'||sub.customer!==s.payment.customer_id||!obj(charge,s.chargeId,'charge')||charge.refunded!==true||charge.amount_refunded!==s.amount||charge.disputed!==false)return fail('reconciliation_required');
 return await completeSatisfactionRefund(db,{now,snapshot:{eventId:s.eventId,refundId:s.objectId,paymentId:s.paymentId,customerId:s.payment.customer_id,subscriptionId:s.payment.subscription_id,workspaceId:s.payment.workspace_id,currency:'USD',refundStatus:'succeeded',subscriptionStatus:'cancelled',refundedMinor:s.refundedMinor,refundAmountMinor:s.amount,completedAt:r.prior_completed_at??s.eventAt}});
}

export async function reconcileLiveRiskEvent({env,request,rawBody,signature,now,fetcher=fetch}){
 try{
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return fail('invalid_signature');
  if(!liveRiskEventTypes.includes(event.type))return fail('unsupported_event');
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg)return fail('live_reconciliation_disabled');
  const prior=await cfg.db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(prior?.provider_event_id===event.id)return fail('already_applied');
  const get=await liveStripeReader({...cfg,fetcher});
  const s=await readLiveRisk({db:cfg.db,event,get,now});
  if(!s)return fail('reconciliation_required');
  const completion=await qualifiedRefund({db:cfg.db,s,get,now});
  if(completion)return completion;
  const r=await cfg.db.prepare(`INSERT INTO live_payment_risk_observations(event_id,payment_id,charge_id,provider_object_id,kind,provider_status,amount_minor,refunded_minor,event_at,observed_at)
 VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING event_id,payment_id,provider_object_id`).bind(s.eventId,s.paymentId,s.chargeId,s.objectId,s.kind,s.status,s.amount,s.refundedMinor,s.eventAt,s.observedAt).run();
  return confirmedBillingWrite(r,{event_id:s.eventId,payment_id:s.paymentId,provider_object_id:s.objectId})?{applied:true}:fail('reconciliation_required');
 }catch{return fail('reconciliation_required');}
}
