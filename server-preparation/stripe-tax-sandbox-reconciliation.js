// Dedicated sandbox-only reconciliation candidate. No application route imports
// this module yet. It uses signed events + independent provider reads + durable
// tax-mode records; the successful browser redirect is not payment evidence.
import {verifyStripeSandboxEvent,verifyStripeSandboxClockEvent} from './stripe-webhook-signature.js';
import {verifySandboxStripeTaxedInvoicePayment} from './stripe-initial-payment.js';
import {taxMode,controlledTaxPair,stripeId,taxSandboxReader} from './stripe-tax-sandbox-checkout.js';
import {sandboxMarkerVerified} from './sandbox-access.js';
import {isSandboxOrigin} from './stripe-return-url.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {bindingForSandboxClockEvent,sandboxRenewalClockSchemaVerified,verifiedSandboxRenewalClock} from './stripe-tax-sandbox-renewal-clock.js';

const initialTypes=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded']);
const types=new Set([...initialTypes,'invoice.paid','checkout.session.expired']);
const stop=reason=>({applied:false,reason});
const time=v=>Number.isSafeInteger(v)&&v>=0;
const obj=(x,id,type)=>x?.object===type&&x.id===id&&x.livemode===false;
const verifiedCollection=[{country:'US',region:'KY'}]; // Controlled test only.
const verifiedZeroTaxRules=[]; // Explicitly no zero-tax location approved.
const matchesMetadata=(s,a)=>s?.metadata?.checkout_id===a.id&&s.metadata.workspace_id===a.workspace_id&&s.metadata.purpose==='subscription'&&s.metadata.tax_mode===taxMode;
function taxAttempt(a,pairs){
 return a?.environment==='sandbox'&&a.mode===taxMode&&controlledTaxPair(pairs,a.account_id,a.workspace_id)&&stripeId(a.provider_session_id,'cs_test_')&&stripeId(a.provider_price_id,'price_')&&isLaunchSubscriptionPrice(a.plan_key,a.amount_minor);
}
async function attemptBySession(db,sid){
 return db.prepare(`SELECT a.*,m.environment,m.mode FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE a.provider_session_id=?`).bind(sid).first();
}
async function applyMoney(db,{a,event,verified,customerId,subscriptionId,initial,previousEnd,now,clockProof=null}){
 const t=verified?.taxEvidence;
 if(!t||t.taxMode!==taxMode||t.country!=='US'||t.region!=='KY'||t.taxMinor<=0||t.baseMinor!==a.amount_minor||verified.priceId!==a.provider_price_id||t.grossMinor!==verified.amountPaidMinor||!time(verified.paidAt)||verified.paidAt>now||!time(verified.periodEnd)||verified.periodEnd<=now)return stop('reconciliation_required');
 if(initial&&(verified.paidAt<a.created_at||verified.periodEnd>verified.paidAt+32*86400))return stop('reconciliation_required');
 const kind=initial?'initial':'renewal';
 const prior=await db.prepare(`SELECT * FROM subscription_tax_payments WHERE payment_id=? OR invoice_id=?`).bind(verified.paymentId,t.invoiceId).first();
 if(prior){
  const match=prior.payment_id===verified.paymentId&&prior.invoice_id===t.invoiceId&&prior.attempt_id===a.id&&prior.customer_id===customerId&&prior.subscription_id===subscriptionId&&prior.kind===kind&&prior.base_minor===t.baseMinor&&prior.tax_minor===t.taxMinor&&prior.gross_minor===t.grossMinor&&prior.period_end===verified.periodEnd&&(initial||prior.previous_end===verified.periodStart);
  return stop(match?'already_applied':'reconciliation_required');
 }
 if(!initial&&(verified.periodStart!==previousEnd||verified.paidAt<previousEnd-7*86400||verified.periodEnd-previousEnd<28*86400||verified.periodEnd-previousEnd>32*86400))return stop('reconciliation_required');
 const stmt=db.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING payment_id,event_id,invoice_id,attempt_id`)
 .bind(verified.paymentId,event.id,t.invoiceId,a.id,customerId,subscriptionId,kind,t.baseMinor,t.taxMinor,t.grossMinor,t.currency,t.country,t.region,JSON.stringify(t.taxabilityReasons),previousEnd,verified.periodEnd,verified.paidAt,now);
 const expected={payment_id:verified.paymentId,event_id:event.id,invoice_id:t.invoiceId,attempt_id:a.id};
 if(clockProof){
  if(initial||typeof db.batch!=='function'||clockProof.frozenTime!==now)return stop('reconciliation_required');
  // The first insert invokes the unchanged atomic tax/renewal/ledger triggers.
  // The separate immutable clock evidence must commit in the SAME D1 batch.
  // A rejected evidence row rolls back the money and entitlement records.
  const proof=db.prepare(`INSERT INTO sandbox_tax_renewal_clock_evidence(attempt_id,event_id,payment_id,invoice_id,clock_id,previous_end,frozen_time,wall_verified_at,event_created)
   VALUES(?,?,?,?,?,?,?,?,?) RETURNING attempt_id,event_id,payment_id,invoice_id,clock_id`)
   .bind(a.id,event.id,verified.paymentId,t.invoiceId,clockProof.clockId,previousEnd,clockProof.frozenTime,clockProof.wallVerifiedAt,clockProof.eventCreated);
  const result=await db.batch([stmt,proof]);
  if(!Array.isArray(result)||result.length!==2||!confirmedBillingWrite(result[0],expected)||!confirmedBillingWrite(result[1],{...expected,clock_id:clockProof.clockId}))return stop('reconciliation_required');
 }else if(!confirmedBillingWrite(await stmt.run(),expected))return stop('reconciliation_required');
 return {applied:true};
}

async function reconcileInitial({db,event,pairs,get,now}){
 const id=event.data.object.id;
 if(!stripeId(id,'cs_test_'))return stop('reconciliation_required');
 const a=await attemptBySession(db,id);
 if(!taxAttempt(a,pairs)||!['open','completed'].includes(a.state))return stop('reconciliation_required');
 const s=await get('checkout/sessions/'+id);
 if(!obj(s,id,'checkout.session')||!matchesMetadata(s,a)||s.client_reference_id!==a.id||s.mode!=='subscription'||s.status!=='complete'||s.currency!=='usd'||s.automatic_tax?.enabled!==true||s.amount_subtotal!==a.amount_minor)return stop('reconciliation_required');
 if(s.payment_status==='unpaid'&&event.type==='checkout.session.completed')return stop('awaiting_payment');
 if(s.payment_status!=='paid'||!stripeId(s.customer,'cus_')||!stripeId(s.subscription,'sub_')||!stripeId(s.invoice,'in_'))return stop('reconciliation_required');
 const [sub,inv]=await Promise.all([get('subscriptions/'+s.subscription),get('invoices/'+s.invoice)]);
 if(!obj(sub,s.subscription,'subscription')||!matchesMetadata(sub,a)||!obj(inv,s.invoice,'invoice'))return stop('reconciliation_required');
 const verified=await verifySandboxStripeTaxedInvoicePayment({get,sub,inv,invoiceId:s.invoice,customerId:s.customer,billingReason:'subscription_create'},{expectedPriceId:a.provider_price_id,expectedBaseMinor:a.amount_minor,checkoutSession:s,reviewedCollectionRegions:verifiedCollection,reviewedZeroTaxRules:verifiedZeroTaxRules});
 return applyMoney(db,{a,event,verified,customerId:s.customer,subscriptionId:s.subscription,initial:true,previousEnd:null,now});
}
async function reconcileRenewal({db,event,pairs,get,now,clockBinding=null}){
 const id=event.data.object.id;
 if(!stripeId(id,'in_'))return stop('reconciliation_required');
 const inv=await get('invoices/'+id);
 if(!obj(inv,id,'invoice'))return stop('reconciliation_required');
 if(inv.billing_reason==='subscription_create')return stop('initial_invoice_ignored');
 const sid=inv.parent?.subscription_details?.subscription,cid=inv.customer;
 if(inv.billing_reason!=='subscription_cycle'||inv.parent?.type!=='subscription_details'||!stripeId(sid,'sub_')||!stripeId(cid,'cus_'))return stop('reconciliation_required');
 const a=await db.prepare(`SELECT a.*,m.environment,m.mode,b.period_end,b.provider_customer_id,b.provider_subscription_id,b.status AS billing_status,b.plan_key AS billing_plan
 FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id
 JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE b.provider_subscription_id=?`).bind(sid).first();
 if(!taxAttempt(a,pairs)||a.state!=='completed'||a.provider_subscription_id!==sid||a.provider_customer_id!==cid||a.billing_plan!==a.plan_key||a.billing_status!=='active'||!time(a.period_end))return stop('reconciliation_required');
 const sub=await get('subscriptions/'+sid);
 if(!obj(sub,sid,'subscription')||!matchesMetadata(sub,a))return stop('reconciliation_required');
 const verified=await verifySandboxStripeTaxedInvoicePayment({get,sub,inv,invoiceId:id,customerId:cid,billingReason:'subscription_cycle'},{expectedPriceId:a.provider_price_id,expectedBaseMinor:a.amount_minor,checkoutSession:null,reviewedCollectionRegions:verifiedCollection,reviewedZeroTaxRules:verifiedZeroTaxRules});
 if(clockBinding){
  const clockProof=await verifiedSandboxRenewalClock({get,binding:clockBinding,a,sub,inv,event,wall:now});
  if(!clockProof)return stop('reconciliation_required');
  // Logical time is only for this exact test-clock ledger write. It is never
  // used for verifying the signature, sessions, live payments or other events.
  return applyMoney(db,{a,event,verified,customerId:cid,subscriptionId:sid,initial:false,previousEnd:a.period_end,now:clockProof.frozenTime,clockProof});
 }
 return applyMoney(db,{a,event,verified,customerId:cid,subscriptionId:sid,initial:false,previousEnd:a.period_end,now});
}
async function reconcileExpiry({db,event,pairs,get,now}){
 const id=event.data.object.id;
 if(!stripeId(id,'cs_test_'))return stop('reconciliation_required');
 const a=await attemptBySession(db,id);
 if(!taxAttempt(a,pairs)||!['open','expired'].includes(a.state))return stop('reconciliation_required');
 const s=await get('checkout/sessions/'+id);
 if(!obj(s,id,'checkout.session')||!matchesMetadata(s,a)||s.client_reference_id!==a.id||s.mode!=='subscription'||s.status!=='expired'||s.payment_status!=='unpaid'||s.subscription!=null||s.payment_intent!=null||s.automatic_tax?.enabled!==true||
 s.amount_subtotal!==a.amount_minor||s.currency!=='usd'||(s.amount_total!=null&&(!Number.isSafeInteger(s.amount_total)||s.amount_total<s.amount_subtotal))||!time(s.expires_at)||s.expires_at<a.created_at||s.expires_at>now)return stop('reconciliation_required');
 if(a.state==='expired')return stop('already_applied');
 const write=await db.prepare(`UPDATE checkout_attempts SET state='expired',updated_at=? WHERE id=? AND workspace_id=? AND provider_session_id=? AND state='open' AND updated_at<=? AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations WHERE attempt_id=?) RETURNING id,state`).bind(now,a.id,a.workspace_id,id,now,a.id).run();
 return confirmedBillingWrite(write,{id:a.id,state:'expired'})?{applied:true}:stop('reconciliation_required');
}

// This enable switch is for reconciliation, independent of the new Checkout
// switch. Suspended new purchases must not discard previously paid events.
export async function reconcileTaxSandboxEvent({db,origin,enabled,pairs,rawBody,signature,webhookSecret,secret,expectedAccountId,now,fetcher=fetch}){
 try{
  if(enabled!==true||!isSandboxOrigin(origin))return stop('sandbox_disabled');
  const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
  if(!event)return stop('invalid_signature');
  if(!types.has(event.type))return stop('unsupported_event');
  if(!await sandboxMarkerVerified(db,origin))return stop('sandbox_disabled');
  const prior=await db.prepare('SELECT event_id FROM subscription_tax_payments WHERE event_id=?').bind(event.id).first();
  if(prior?.event_id===event.id)return stop('already_applied');
  const get=await taxSandboxReader({secret,expectedAccountId,fetcher});
  if(initialTypes.has(event.type))return await reconcileInitial({db,event,pairs,get,now});
  if(event.type==='invoice.paid')return await reconcileRenewal({db,event,pairs,get,now});
  return await reconcileExpiry({db,event,pairs,get,now});
 }catch{return stop('reconciliation_required');}
}

// Isolated test-clock branch: the caller must validate the exact, short-lived
// server-side configuration with checkout disabled. A verified current
// provider clock cannot grant an entitlement anywhere outside that staging DB.
export async function reconcileTaxSandboxClockRenewal({db,origin,enabled,pairs,clockBindings,rawBody,signature,webhookSecret,secret,expectedAccountId,now,fetcher=fetch}){
 try{
  if(enabled!==true||origin!=='https://businesscheck-staging.pages.dev'||!await sandboxMarkerVerified(db,origin)||!await sandboxRenewalClockSchemaVerified(db))return stop('sandbox_disabled');
  const event=await verifyStripeSandboxClockEvent({rawBody,signature,secret:webhookSecret,now});
  const b=bindingForSandboxClockEvent(event,clockBindings);
  if(!b||!controlledTaxPair(pairs,b.account,b.workspace))return stop('invalid_signature');
  const prior=await db.prepare(`SELECT attempt_id,event_id,invoice_id,clock_id,previous_end FROM sandbox_tax_renewal_clock_evidence WHERE event_id=? OR invoice_id=? OR attempt_id=?`).bind(event.id,event.data.object.id,b.attemptId).first();
  if(prior)return stop(prior.attempt_id===b.attemptId&&prior.invoice_id===event.data.object.id&&prior.clock_id===b.clockId&&prior.previous_end===b.previousEnd?'already_applied':'reconciliation_required');
  // A pre-existing ordinary payment cannot be relabeled as a simulation.
  const existing=await db.prepare('SELECT event_id FROM subscription_tax_payments WHERE event_id=? OR invoice_id=?').bind(event.id,event.data.object.id).first();
  if(existing)return stop('reconciliation_required');
  const get=await taxSandboxReader({secret,expectedAccountId,fetcher,simulationReads:true});
  return await reconcileRenewal({db,event,pairs,get,now,clockBinding:b});
 }catch{return stop('reconciliation_required');}
}
