import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
import {verifyStripeInvoicePayment} from './stripe-initial-payment.js';
import {applyRenewal} from './subscription-renewal.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
// Local workspace and checkout IDs use the application's UUID-compatible identifier format.
const validLocalId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);

// Accept only a recurring, single-price card invoice for the currently active
// sandbox subscription. Never initiate a charge or infer payment from an event.
export async function readStripeRenewal({event,secret,fetcher=fetch}){
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||event.type!=='invoice.paid'||!valid(event.id,'evt_'))return null;
 const invoiceId=event.data?.object?.id;
 if(!valid(invoiceId,'in_'))return null;
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Stripe renewal requires reconciliation');
  return r.json();
 }
 const inv=await get('invoices/'+invoiceId);
 if(inv?.id!==invoiceId||inv.object!=='invoice'||inv.livemode!==false)return null;
 // Initial purchases are handled by the checkout completion workflow.
 if(inv.billing_reason==='subscription_create')return {ignored:true};
 const subscriptionId=inv.parent?.subscription_details?.subscription,customerId=inv.customer;
 if(inv.billing_reason!=='subscription_cycle'||inv.status!=='paid'||inv.parent?.type!=='subscription_details'||!valid(subscriptionId,'sub_')||!valid(customerId,'cus_'))return null;
 const sub=await get('subscriptions/'+subscriptionId);
 if(sub?.id!==subscriptionId||sub.object!=='subscription'||sub.livemode!==false||sub.metadata?.purpose!=='subscription'||!validLocalId(sub.metadata.workspace_id)||!validLocalId(sub.metadata.checkout_id))return null;
 const verified=await verifyStripeInvoicePayment({get,sub,inv,invoiceId,customerId,billingReason:'subscription_cycle'});
 if(!verified)return null;
 return {eventId:event.id,workspaceId:sub.metadata.workspace_id,customerId,subscriptionId,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:false,quantity:1,currency:'USD',interval:'month',...verified};
}
export async function reconcileStripeRenewal({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 if(event.type!=='invoice.paid')return {applied:false,reason:'unsupported_event'};
 const snapshot=await readStripeRenewal({event,secret,fetcher});
 if(snapshot?.ignored)return {applied:false,reason:'initial_invoice_ignored'};
 if(!snapshot)return {applied:false,reason:'reconciliation_required'};
 return applyRenewal(db,{snapshot,now});
}
