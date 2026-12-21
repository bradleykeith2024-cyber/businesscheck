import {verifyStripeInvoicePayment} from './stripe-initial-payment.js';
import {validateRenewal} from './subscription-renewal.js';

const localId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const providerId=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const matches=(v,id,type)=>v?.id===id&&v.object===type&&v.livemode===false;
// Resolve an existing completed checkout and its exact, currently active
// billing linkage. No Stripe identifier or logical time comes from the caller.
const localQuery=`SELECT a.id AS attempt_id,a.workspace_id,a.account_id,a.provider_price_id,a.amount_minor,
 b.provider_customer_id,b.provider_subscription_id,b.plan_key,b.status,b.period_end,b.updated_at
 FROM checkout_attempts a JOIN initial_subscription_activations i ON i.attempt_id=a.id
 JOIN billing_accounts b ON b.workspace_id=a.workspace_id AND b.provider_subscription_id=i.subscription_id
 AND b.provider_customer_id=i.customer_id AND b.plan_key=a.plan_key
 WHERE a.id=? AND a.state='completed' AND b.status='active'`;

// Read-only sandbox evidence. This never processes a webhook, advances a
// test clock, issues a charge, or applies a renewal. Do not pass its logical
// time to the webhook signature verifier, any mutation, or entitlement code.
export async function inspectRenewalClock({db,attemptId,secret,now,fetcher=fetch}){
 if(!db||!localId(attemptId)||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||!Number.isSafeInteger(now)||now<0)throw Error('Invalid renewal inspection');
 const local=()=>db.prepare(localQuery).bind(attemptId).first();
 const billing=await local();
 if(!billing)return null;
 const base={kind:'renewal',attemptId,readOnly:true,checkedAt:now,subscriptionMatched:false,clockMatched:false,paymentMatched:false,wallClockValidationPassed:false,testClockValidationPassed:false,signedEventVerified:false,databaseWriteVerified:false,productionReady:false};
 let result={...base};
 async function finish(assessment){
  const latest=await local();
  // A race is not successful preflight evidence; compare all selected fields.
  if(!latest||Object.keys(billing).some(k=>billing[k]!==latest[k]))return {...base,assessment:'local_state_changed'};
  return {...result,assessment};
 }
 if(!localId(billing.workspace_id)||!providerId(billing.provider_customer_id,'cus_')||!providerId(billing.provider_subscription_id,'sub_')||!providerId(billing.provider_price_id,'price_')||!Number.isSafeInteger(billing.amount_minor)||billing.amount_minor<=0||!Number.isSafeInteger(billing.period_end))return finish('local_linkage_invalid');
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Provider inspection failed');
  return r.json();
 }
 try{
  const sub=await get('subscriptions/'+billing.provider_subscription_id);
  if(!matches(sub,billing.provider_subscription_id,'subscription')||sub.status!=='active'||sub.customer!==billing.provider_customer_id||sub.metadata?.purpose!=='subscription'||sub.metadata.checkout_id!==attemptId||sub.metadata.workspace_id!==billing.workspace_id)return finish('subscription_mismatch');
  result.subscriptionMatched=true;
  if(sub.test_clock===null)return finish('no_test_clock');
  const clockId=sub.test_clock;
  if(!providerId(clockId,'clock_')||!providerId(sub.latest_invoice,'in_'))return finish('clock_mismatch');
  const customer=await get('customers/'+billing.provider_customer_id);
  if(!matches(customer,billing.provider_customer_id,'customer')||customer.deleted===true||customer.test_clock!==clockId)return finish('clock_mismatch');
  const clock=await get('test_helpers/test_clocks/'+clockId);
  if(!matches(clock,clockId,'test_helpers.test_clock')||!Number.isSafeInteger(clock.frozen_time)||clock.frozen_time<0)return finish('clock_mismatch');
  if(clock.status!=='ready')return finish('clock_not_ready');
  result.clockMatched=true;
  const inv=await get('invoices/'+sub.latest_invoice);
  if(!matches(inv,sub.latest_invoice,'invoice')||inv.customer!==billing.provider_customer_id||inv.parent?.type!=='subscription_details'||inv.parent.subscription_details?.subscription!==sub.id||inv.test_clock!==clockId)return finish('invoice_mismatch');
  if(inv.billing_reason==='subscription_create')return finish('awaiting_renewal');
  if(inv.billing_reason!=='subscription_cycle'||inv.status!=='paid')return finish('renewal_not_verified');
  const verified=await verifyStripeInvoicePayment({get,sub,inv,invoiceId:inv.id,customerId:billing.provider_customer_id,billingReason:'subscription_cycle'});
  if(!verified)return finish('renewal_not_verified');
  result.paymentMatched=true;
  // A synthetic identifier satisfies the shape of the pure validator only.
  // It is never a provider event ID and never returned or persisted.
  const snapshot={eventId:'diagnostic_no_event',workspaceId:billing.workspace_id,customerId:billing.provider_customer_id,subscriptionId:sub.id,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:false,quantity:1,currency:'USD',interval:'month',...verified};
  result.wallClockValidationPassed=!!validateRenewal({billing,snapshot,now});
  result.testClockValidationPassed=!!validateRenewal({billing,snapshot,now:clock.frozen_time});
  const assessment=result.wallClockValidationPassed?'wall_clock_validation_passed':result.testClockValidationPassed?'test_clock_validation_only':'renewal_validation_failed';
  return finish(assessment);
 }catch{return finish('provider_unavailable');}
}
