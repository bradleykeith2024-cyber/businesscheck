import {verifyExclusiveTaxEvidence} from './stripe-exclusive-tax-evidence.js';
import {noTaxOnCheckout,noTaxOnSubscriptionInvoice} from './stripe-no-tax.js';
import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
import {applyInitialSubscription} from './subscription-activation.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const single=list=>list?.has_more===false&&Array.isArray(list.data)&&list.data.length===1?list.data[0]:null;
const object=(v,id,type,live=false)=>v?.id===id&&v.object===type&&v.livemode===live;

// Shared invoice verification for the initial charge and consecutive renewals.
// get is supplied by the authenticated, pinned-version sandbox reader.
async function verifyInvoicePayment({get,sub,inv,invoiceId,customerId,billingReason},live,taxed=null){
 if(!['subscription_create','subscription_cycle'].includes(billingReason)||!object(sub,sub?.id,'subscription',live)||sub.status!=='active'||sub.customer!==customerId||sub.latest_invoice!==invoiceId)return null;
 if(!taxed&&!noTaxOnSubscriptionInvoice(sub,inv))return null;
 const item=single(sub.items),price=item?.price;
 if(!item||item.quantity!==1||!valid(price?.id,'price_')||price.livemode!==live||price.currency!=='usd'||price.recurring?.interval!=='month'||price.recurring?.interval_count!==1||price.recurring?.usage_type!=='licensed'||!Number.isSafeInteger(price.unit_amount)||price.unit_amount<=0)return null;
 const base=price.unit_amount;
 let taxEvidence=null;
 if(taxed){
  const {expectedPriceId,expectedBaseMinor,checkoutSession,reviewedCollectionRegions,reviewedZeroTaxRules}=taxed;
  const initial=billingReason==='subscription_create';
  if(price.id!==expectedPriceId||base!==expectedBaseMinor||
   (initial&&(!object(checkoutSession,checkoutSession?.id,'checkout.session',live)||
    !valid(checkoutSession.id,live?'cs_live_':'cs_test_'))))return null;
  taxEvidence=verifyExclusiveTaxEvidence({price,invoice:inv,subscription:sub,checkoutSession,initial,reviewedCollectionRegions,reviewedZeroTaxRules});
  if(!taxEvidence)return null;
 }
 const amount=taxEvidence?.grossMinor??base;
 if(!object(inv,invoiceId,'invoice',live)||inv.customer!==customerId||inv.parent?.type!=='subscription_details'||inv.parent.subscription_details?.subscription!==sub.id||inv.billing_reason!==billingReason||inv.status!=='paid'||inv.currency!=='usd'||inv.amount_paid!==amount||inv.total!==amount||inv.amount_remaining!==0||inv.post_payment_credit_notes_amount!==0)return null;
 const line=single(inv.lines);
 if(!line||line.amount!==base||line.quantity!==1||line.parent?.subscription_item_details?.subscription_item!==item.id||line.parent.subscription_item_details.proration!==false||line.pricing?.price_details?.price!==price.id||line.period?.start!==item.current_period_start||line.period?.end!==item.current_period_end)return null;
 const payments=await get('invoice_payments?'+new URLSearchParams({invoice:inv.id,limit:'2',status:'paid'}));
 const payment=single(payments),piId=payment?.payment?.payment_intent;
 if(payment?.object!=='invoice_payment'||payment.livemode!==live||payment.invoice!==inv.id||payment.status!=='paid'||payment.currency!=='usd'||payment.amount_paid!==amount||payment.payment?.type!=='payment_intent'||!valid(piId,'pi_'))return null;
 const pi=await get('payment_intents/'+piId);
 if(!object(pi,piId,'payment_intent',live)||pi.status!=='succeeded'||pi.customer!==customerId||pi.currency!=='usd'||pi.amount_received!==amount||!valid(pi.latest_charge,'ch_'))return null;
 const charge=await get('charges/'+pi.latest_charge);
 if(!object(charge,pi.latest_charge,'charge',live)||charge.payment_intent!==piId||charge.customer!==customerId||charge.currency!=='usd'||charge.amount!==amount||charge.amount_captured!==amount||charge.paid!==true||charge.captured!==true||charge.refunded!==false||charge.amount_refunded!==0||charge.disputed!==false||(!live&&charge.payment_method_details?.type!=='card'))return null;
 if(!Number.isSafeInteger(payment.status_transitions?.paid_at)||!Number.isSafeInteger(item.current_period_start)||!Number.isSafeInteger(item.current_period_end)||item.current_period_end<=item.current_period_start)return null;
 return {paymentId:piId,priceId:price.id,amountPaidMinor:amount,paidAt:payment.status_transitions.paid_at,periodStart:item.current_period_start,periodEnd:item.current_period_end,...(taxEvidence?{taxEvidence}:{})};
}

// Fixed-mode wrappers prevent a signed event or caller from selecting its own mode.
export function verifyStripeInvoicePayment(args){return verifyInvoicePayment(args,false);}
export function verifyLiveStripeInvoicePayment(args){return verifyInvoicePayment(args,true);}

// Proposed tax-aware verifier for later separately gated adapters; no route
// or webhook invokes it today. The trusted caller supplies its durable local
// expected catalog price and reviewed collection/zero-tax jurisdiction policy. Existing
// wrappers never select this path, even if a provider sends tax fields.
export function verifySandboxStripeTaxedInvoicePayment(args,taxed){
 return taxed?verifyInvoicePayment(args,false,taxed):null;
}
export function verifyLiveStripeTaxedInvoicePayment(args,taxed){
 return taxed?verifyInvoicePayment(args,true,taxed):null;
}

// All reads use the pinned Basil API version. Only standard, single-price,
// full card payments qualify. Unsupported combinations require reconciliation.
export async function readInitialStripePayment({event,secret,fetcher=fetch}){
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||event.type!=='checkout.session.completed'||!valid(event.id,'evt_'))return null;
 const sessionId=event.data?.object?.id;
 if(!valid(sessionId,'cs_test_'))return null;
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Stripe read requires reconciliation');
  return r.json();
 }
 const s=await get('checkout/sessions/'+sessionId);
 if(!noTaxOnCheckout(s)||!object(s,sessionId,'checkout.session')||s.mode!=='subscription'||s.status!=='complete'||s.payment_status!=='paid'||s.currency!=='usd'||!valid(s.customer,'cus_')||!valid(s.subscription,'sub_')||!valid(s.invoice,'in_'))return null;
 const checkoutId=s.metadata?.checkout_id,workspaceId=s.metadata?.workspace_id;
 if(typeof checkoutId!=='string'||!checkoutId||checkoutId!==s.client_reference_id||typeof workspaceId!=='string'||!workspaceId||s.metadata?.purpose!=='subscription')return null;
 const [sub,inv]=await Promise.all([get('subscriptions/'+s.subscription),get('invoices/'+s.invoice)]);
 if(!object(sub,s.subscription,'subscription')||sub.status!=='active'||sub.customer!==s.customer||sub.latest_invoice!==s.invoice||sub.metadata?.checkout_id!==checkoutId||sub.metadata?.workspace_id!==workspaceId||sub.metadata?.purpose!=='subscription')return null;
 const verified=await verifyStripeInvoicePayment({get,sub,inv,invoiceId:s.invoice,customerId:s.customer,billingReason:'subscription_create'});
 if(!verified||s.amount_total!==verified.amountPaidMinor||s.amount_subtotal!==verified.amountPaidMinor)return null;
 return {eventId:event.id,checkoutId,sessionId,workspaceId,customerId:s.customer,subscriptionId:sub.id,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:true,quantity:1,currency:'USD',interval:'month',...verified};

}

// Internal sandbox handler, deliberately not exposed as a public route yet.
export async function reconcileInitialStripeEvent({db,rawBody,signature,webhookSecret,secret,enabled,policy,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 if(event.type!=='checkout.session.completed')return {applied:false,reason:'unsupported_event'};
 const snapshot=await readInitialStripePayment({event,secret,fetcher});
 if(!snapshot)return {applied:false,reason:'reconciliation_required'};
 return applyInitialSubscription(db,{snapshot,policy,now});
}

