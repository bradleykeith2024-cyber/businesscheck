import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
import {applySubscriptionNotice} from './subscription-notices.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
// Local workspace and checkout IDs use the application's UUID-compatible identifier format.
const validLocalId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const types=['invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted'];

// Read current Stripe state before recording a notice. Use the locally
// verified paid-through date rather than an unpaid provider billing period.
export async function readStripeNotice({event,secret,db,fetcher=fetch}){
 if(typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||!types.includes(event.type)||!valid(event.id,'evt_')||!Number.isSafeInteger(event.created))return null;
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Stripe notice requires reconciliation');
  return r.json();
 }
 let subId=event.data?.object?.id,invoice=null;
 if(event.type==='invoice.payment_failed'){
  if(!valid(subId,'in_'))return null;
  invoice=await get('invoices/'+subId);
  if(invoice?.id!==subId||invoice.object!=='invoice'||invoice.livemode!==false||invoice.billing_reason!=='subscription_cycle'||invoice.status!=='open'||invoice.attempted!==true||!Number.isSafeInteger(invoice.amount_remaining)||invoice.amount_remaining<=0||invoice.parent?.type!=='subscription_details')return null;
  subId=invoice.parent.subscription_details?.subscription;
 }
 if(!valid(subId,'sub_'))return null;
 const sub=await get('subscriptions/'+subId);
 if(sub?.id!==subId||sub.object!=='subscription'||sub.livemode!==false||!valid(sub.customer,'cus_')||sub.metadata?.purpose!=='subscription'||!validLocalId(sub.metadata.workspace_id)||!validLocalId(sub.metadata.checkout_id))return null;
 const billing=await db.prepare("SELECT workspace_id,provider_customer_id,provider_subscription_id,period_end FROM billing_accounts WHERE provider_subscription_id=?").bind(subId).first();
 if(!billing||billing.workspace_id!==sub.metadata.workspace_id||billing.provider_customer_id!==sub.customer||!Number.isSafeInteger(billing.period_end))return null;
 const base={eventId:event.id,workspaceId:billing.workspace_id,customerId:sub.customer,subscriptionId:subId,observedAt:event.created,paidPeriodEnd:billing.period_end};
 if(invoice){
  if(invoice.customer!==sub.customer||sub.latest_invoice!==invoice.id||!['active','past_due','unpaid'].includes(sub.status))return null;
  return {...base,kind:'payment_failed',status:sub.status,paymentStatus:'failed'};
 }
 if(event.type==='customer.subscription.deleted'){
  if(sub.status!=='canceled'||!Number.isSafeInteger(sub.ended_at)||sub.ended_at>event.created||event.created<billing.period_end)return null;
  return {...base,kind:'ended',status:'cancelled'};
 }
 // Do not treat unrelated subscription updates as cancellation reversals.
 const previous=event.data?.previous_attributes?.cancel_at_period_end;
 const reported=event.data?.object?.cancel_at_period_end;
 if(typeof previous!=='boolean'||typeof reported!=='boolean'||previous===reported)return {ignored:true};
 if(sub.status!=='active'||sub.cancel_at_period_end!==reported)return null;
 return {...base,kind:reported?'cancel_scheduled':'cancel_reversed',status:'active',cancelAtPeriodEnd:reported};
}
export async function reconcileStripeNotice({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 if(!types.includes(event.type))return {applied:false,reason:'unsupported_event'};
 const snapshot=await readStripeNotice({event,secret,db,fetcher});
 if(snapshot?.ignored)return {applied:false,reason:'unrelated_update'};
 if(!snapshot)return {applied:false,reason:'reconciliation_required'};
 return applySubscriptionNotice(db,{snapshot,now});
}
