// Draft live tax-mode reconciliation. All provider requests are GETs.
// Signed events and durable payment/checkout references are authoritative.
// Draft-only routing is gated; no live refund, reversal or checkout is initiated.
import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {readLiveNotice} from './stripe-live-lifecycle.js';
import {applySubscriptionNotice} from './subscription-notices.js';
import {verifyFullTaxedRefund} from './stripe-tax-refund-evidence.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {liveTaxRefundSchemaVerified,confirmCompletedLiveRefundEvent} from './stripe-live-tax-refund-completion.js';
const mode='stripe_automatic_exclusive';
const valid=(s,p)=>typeof s==='string'&&s.startsWith(p)&&s.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(s);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const obj=(o,id,type)=>o?.object===type&&o.id===id&&o.livemode===true;
const stop=reason=>({applied:false,reason});
const lifecycle=new Set(['invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted']);
const refunds=new Set(['refund.created','refund.updated']);
const matches=(s,a)=>s.metadata?.purpose==='subscription'&&s.metadata.tax_mode===mode&&s.metadata.checkout_id===a.attempt_id&&s.metadata.workspace_id===a.workspace_id;
async function context({env,request,rawBody,signature,now,fetcher},types,flag){
 const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
 if(!event)return {error:'invalid_signature'};
 if(!types.has(event.type)||event.created>now)return {error:'unsupported_event'};
 if(request.method!=='POST'||env[flag]!=='true'||env.LIVE_TAX_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_MODE!==mode)return {error:'live_tax_reconciliation_disabled'};
 const cfg=await liveWebhookConfig(request,env);
 if(!cfg||await taxSandboxSchema(cfg.db)!=='installed')return {error:'live_tax_reconciliation_disabled'};
 const get=await liveStripeReader({...cfg,fetcher});
 return {...cfg,event,get};
}

// Cancellation and payment failure cannot shorten an existing paid period.
// Ordinary tax-mode notices use the existing atomic notice writer only
// after resolving the exact durable tax subscription. Early cancellations
// are never acknowledged as completed refunds by this adapter.
export async function reconcileLiveTaxLifecycle(args){
 try{
  const c=await context(args,lifecycle,'LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED');
  if(c.error)return stop(c.error);
  const {db,event,get}=c,now=args.now;
  let sid=event.data.object.id,invoice=null;
  if(event.type==='invoice.payment_failed'){
   if(!valid(sid,'in_'))return stop('reconciliation_required');
   invoice=await get('invoices/'+sid);
   if(!obj(invoice,sid,'invoice')||invoice.parent?.type!=='subscription_details'||invoice.automatic_tax?.enabled!==true)return stop('reconciliation_required');
   sid=invoice.parent.subscription_details?.subscription;
  }
  if(!valid(sid,'sub_'))return stop('reconciliation_required');
  const a=await db.prepare(`SELECT a.id AS attempt_id,a.workspace_id,a.provider_session_id,i.customer_id,i.subscription_id,
   t.period_end AS initial_period_end,b.period_end,b.status AS billing_status
   FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id
   JOIN checkout_tax_modes m ON m.attempt_id=a.id JOIN subscription_tax_payments t ON t.payment_id=i.payment_id AND t.attempt_id=a.id
   LEFT JOIN billing_accounts b ON b.workspace_id=a.workspace_id AND b.provider_subscription_id=i.subscription_id AND b.provider_customer_id=i.customer_id
   WHERE i.subscription_id=? AND m.environment='live' AND m.mode=? AND a.state='completed' AND t.kind='initial'`).bind(sid,mode).first();
  if(!a||!valid(a.provider_session_id,'cs_live_')||a.subscription_id!==sid||!valid(a.customer_id,'cus_') )return stop('reconciliation_required');
  const sub=await get('subscriptions/'+sid);
  if(!obj(sub,sid,'subscription')||sub.customer!==a.customer_id||sub.automatic_tax?.enabled!==true||!matches(sub,a)||invoice&&invoice.customer!==a.customer_id)return stop('reconciliation_required');
  // Validate a replay against the exact durable notice; never acknowledge
  // a duplicate ID belonging to another payment or subscription.
  const prior=await db.prepare('SELECT * FROM subscription_notices WHERE event_id=?').bind(event.id).first();
  if(prior){
   const matchingKind=event.type==='invoice.payment_failed'?'payment_failed':event.type==='customer.subscription.deleted'?'ended':
    event.data.object.cancel_at_period_end===true?'cancel_scheduled':event.data.object.cancel_at_period_end===false?'cancel_reversed':null;
   return stop(prior.subscription_id===sid&&prior.customer_id===a.customer_id&&prior.workspace_id===a.workspace_id&&prior.observed_at===event.created&&prior.kind===matchingKind?'already_applied':'reconciliation_required');
  }
  if(!time(a.period_end))return stop('reconciliation_required');
  if(event.type==='customer.subscription.deleted'&&(!time(sub.ended_at)||sub.ended_at<a.period_end||event.created<a.period_end))return stop('tax_refund_or_early_cancellation_pending');
  const existing=await db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(existing)return stop('reconciliation_required');
  // Use the same provider objects for both checks (no unverified re-read).
  const verifiedGet=async path=>{
   if(path==='subscriptions/'+sid)return sub;
   if(invoice&&path==='invoices/'+invoice.id)return invoice;
   throw Error('Unexpected notice provider path');
  };
  const snapshot=await readLiveNotice({db,event,get:verifiedGet,now});
  if(snapshot?.ignored)return stop(snapshot.reason);
  if(!snapshot||snapshot.workspaceId!==a.workspace_id||snapshot.customerId!==a.customer_id||snapshot.subscriptionId!==sid||snapshot.paidPeriodEnd!==a.period_end)return stop('reconciliation_required');
  return await applySubscriptionNotice(db,{snapshot,now});
 }catch{return stop('reconciliation_required');}
}

// Only the exact first purchase with an approved 14-day satisfaction request
// can qualify for this conservative full-refund workflow. This records no
// completion; partial, renewal, dispute and unsolicited refunds require
// individual review. Full charge refund is NOT proof of tax report reversal.
export async function verifyLiveTaxRefundEvent(args){
 try{
  const c=await context(args,refunds,'LIVE_TAX_REFUND_RECONCILIATION_ENABLED');
  if(c.error)return {verified:false,reason:c.error};
  const {db,event,get}=c,now=args.now,id=event.data.object.id;
  const reject=()=>({verified:false,reason:'reconciliation_required'});
  if(!valid(id,'re_'))return reject();
  const refund=await get('refunds/'+id);
  if(refund?.id!==id||refund.object!=='refund'||!valid(refund.payment_intent,'pi_')||!valid(refund.charge,'ch_')||!time(refund.created)||refund.created>event.created)return reject();
  if(args.recordObservation===true&&args.env.LIVE_TAX_REFUND_OBSERVATION_ENABLED==='true'&&args.env.LIVE_TAX_REFUND_COMPLETION_ENABLED==='true'&&args.env.LIVE_TAX_ADMISSION_SCOPE==='kentucky_only'&&await liveTaxRefundSchemaVerified(db)&&
   await confirmCompletedLiveRefundEvent({...c,refund,now}))return {verified:true,reason:'already_completed',taxReportVerified:true,completionAllowed:false};
  const r=await db.prepare(`SELECT t.*,p.refunded_minor,q.review_id,q.account_id,q.workspace_id,ap.approved_at,ap.approved_by
   FROM subscription_tax_payments t JOIN checkout_attempts a ON a.id=t.attempt_id
   JOIN checkout_tax_modes m ON m.attempt_id=a.id
   JOIN initial_subscription_activations i ON i.payment_id=t.payment_id AND i.attempt_id=a.id
   JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id
   JOIN customer_refund_requests q ON q.payment_id=t.payment_id AND q.account_id=a.account_id AND q.workspace_id=a.workspace_id
   JOIN refund_reviews rv ON rv.id=q.review_id AND rv.provider_payment_id=q.payment_id AND rv.workspace_id=q.workspace_id
   JOIN satisfaction_refund_approvals ap ON ap.review_id=q.review_id AND ap.requested_at=q.requested_at
   JOIN billing_accounts b ON b.workspace_id=a.workspace_id AND b.provider_subscription_id=t.subscription_id AND b.provider_customer_id=t.customer_id
   WHERE t.payment_id=? AND t.kind='initial' AND m.environment='live' AND m.mode=?
   AND substr(a.provider_session_id,1,8)='cs_live_' AND a.state='completed' AND a.amount_minor=t.base_minor
   AND i.subscription_id=t.subscription_id AND i.customer_id=t.customer_id AND i.period_end=t.period_end AND i.paid_at=t.paid_at
   AND p.status='succeeded' AND p.purpose='subscription' AND p.currency='USD' AND p.gross_minor=t.gross_minor AND p.refunded_minor=0
   AND q.category='satisfaction' AND rv.reason_category='satisfaction' AND rv.status='approved'
   AND ap.approved_by<>q.account_id AND q.requested_at BETWEEN t.paid_at AND t.paid_at+1209600 AND ap.approved_at<=?
   AND b.period_end=t.period_end AND b.plan_key=a.plan_key AND b.status IN ('active','cancelled')
   AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=t.subscription_id)
   AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions x WHERE x.payment_id=t.payment_id)
   AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations x WHERE x.payment_id=t.payment_id AND x.kind IN ('dispute','fraud_warning'))`).bind(refund.payment_intent,mode,refund.created).first();
  if(!r||!valid(r.invoice_id,'in_')||!valid(r.subscription_id,'sub_'))return reject();
  const [invoice,paymentIntent,charge,subscription]=await Promise.all([get('invoices/'+r.invoice_id),get('payment_intents/'+r.payment_id),get('charges/'+refund.charge),get('subscriptions/'+r.subscription_id)]);
  if(!matches(subscription,r)||subscription.automatic_tax?.enabled!==true)return reject();
  const e=verifyFullTaxedRefund({record:r,invoice,paymentIntent,charge,refund,subscription,live:true,now});
  if(!e)return reject();
  if(args.recordObservation===true){
   if(args.env.LIVE_TAX_REFUND_OBSERVATION_ENABLED!=='true'||args.env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||!await liveTaxRefundSchemaVerified(db))return reject();
   const prior=await db.prepare('SELECT * FROM live_tax_refund_observations WHERE payment_id=? OR refund_id=? OR event_id=?').bind(e.paymentId,e.refundId,event.id).first();
   if(prior){
    if(prior.payment_id!==e.paymentId||prior.review_id!==r.review_id||prior.invoice_id!==e.invoiceId||prior.refund_id!==e.refundId||prior.charge_id!==refund.charge||
     prior.provider_account_id!==c.accountId||prior.base_minor!==e.baseMinor||prior.tax_minor!==e.taxMinor||prior.gross_minor!==e.grossMinor||prior.refund_created_at!==refund.created)return reject();
   }else{
    const w=await db.prepare(`INSERT INTO live_tax_refund_observations(payment_id,review_id,invoice_id,refund_id,charge_id,event_id,provider_account_id,base_minor,tax_minor,gross_minor,refund_created_at,event_created_at,observed_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING payment_id,review_id,refund_id,event_id`).bind(e.paymentId,r.review_id,e.invoiceId,e.refundId,refund.charge,event.id,c.accountId,e.baseMinor,e.taxMinor,e.grossMinor,refund.created,event.created,now).run();
    if(!confirmedBillingWrite(w,{payment_id:e.paymentId,review_id:r.review_id,refund_id:e.refundId,event_id:event.id}))return reject();
   }
  }
  return {verified:true,reason:'tax_report_review_required',taxReportVerified:false,completionAllowed:false,baseMinor:e.baseMinor,taxMinor:e.taxMinor,grossMinor:e.grossMinor,currency:e.currency};
 }catch{return {verified:false,reason:'reconciliation_required'};}
}
