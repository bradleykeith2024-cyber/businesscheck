import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {noTaxOnCheckout,noTaxOnSubscriptionInvoice} from './stripe-no-tax.js';
import {applySubscriptionNotice} from './subscription-notices.js';

const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const obj=(o,id,type)=>o?.object===type&&o.id===id&&o.livemode===true;
const notices=new Set(['invoice.payment_failed','customer.subscription.created','customer.subscription.updated','customer.subscription.deleted']);
const sessionEvents=new Set(['checkout.session.expired','checkout.session.async_payment_failed']);
const fail=reason=>({applied:false,reason});

// No local clock or browser navigation can release an unresolved attempt.
// Provider-confirmed expiry is safe only when no subscription/payment exists.
export async function reconcileLiveSessionTerminal({db,event,get,now}){
 const id=event.data?.object?.id;
 if(!sessionEvents.has(event.type)||!valid(id,'cs_live_'))return fail('invalid_event');
 const attempt=await db.prepare('SELECT id,workspace_id,state,provider_session_id,amount_minor,created_at FROM checkout_attempts WHERE provider_session_id=?').bind(id).first();
 if(!attempt||!local(attempt.id)||!local(attempt.workspace_id)||attempt.provider_session_id!==id)return fail('reconciliation_required');
 const s=await get('checkout/sessions/'+id);
 if(!noTaxOnCheckout(s)||s?.metadata?.tax_mode!=null||!obj(s,id,'checkout.session')||s.mode!=='subscription'||s.payment_status!=='unpaid'||s.currency!=='usd'||s.client_reference_id!==attempt.id||s.metadata?.checkout_id!==attempt.id||s.metadata?.purpose!=='subscription'||s.amount_total!==attempt.amount_minor)return fail('reconciliation_required');
 let state;
 if(event.type==='checkout.session.expired'){
  if(s.status!=='expired'||s.subscription!=null||s.payment_intent!=null||!Number.isSafeInteger(s.expires_at)||s.expires_at>now||s.expires_at<attempt.created_at)return fail('reconciliation_required');
  state='expired';
 }else{
  // A late payment attempt could still succeed. Only allow another checkout
  // if the subscription and invoice are terminal with zero paid amounts.
  if(s.status!=='complete'||!valid(s.subscription,'sub_')||!valid(s.invoice,'in_')||!valid(s.customer,'cus_'))return fail('reconciliation_required');
  const [sub,inv]=await Promise.all([get('subscriptions/'+s.subscription),get('invoices/'+s.invoice)]);
  if(!noTaxOnSubscriptionInvoice(sub,inv)||sub?.metadata?.tax_mode!=null||inv?.parent?.subscription_details?.metadata?.tax_mode!=null||!obj(sub,s.subscription,'subscription')||!['canceled','incomplete_expired'].includes(sub.status)||sub.customer!==s.customer||sub.latest_invoice!==s.invoice||sub.metadata?.checkout_id!==attempt.id||!obj(inv,s.invoice,'invoice')||inv.status!=='void'||inv.amount_paid!==0||inv.customer!==s.customer||inv.parent?.subscription_details?.subscription!==sub.id)return fail('reconciliation_required');
  state='failed';
 }
 if(attempt.state===state)return fail('already_applied');
 if(attempt.state!=='open')return fail('reconciliation_required');
 const r=await db.prepare("UPDATE checkout_attempts SET state=?,updated_at=? WHERE id=? AND workspace_id=? AND provider_session_id=? AND state='open' AND updated_at<=?").bind(state,now,attempt.id,attempt.workspace_id,id,now).run();
 return r?.success===true&&r.meta?.changes===1?{applied:true}:fail('reconciliation_required');
}

export async function readLiveNotice({db,event,get,now}){
 if(!notices.has(event.type)||!valid(event.id,'evt_')||!Number.isSafeInteger(event.created)||event.created>now)return null;
 let sid=event.data?.object?.id,invoice=null;
 if(event.type==='invoice.payment_failed'){
  if(!valid(sid,'in_'))return null;
  invoice=await get('invoices/'+sid);
  if(!obj(invoice,sid,'invoice'))return null;
  if(invoice.billing_reason==='subscription_create')return {ignored:true,reason:'initial_invoice_ignored'};
  if(invoice.billing_reason!=='subscription_cycle'||invoice.parent?.type!=='subscription_details')return null;
  if(invoice.status==='paid')return {ignored:true,reason:'superseded_payment_failure'};
  if(invoice.status!=='open'||invoice.attempted!==true||!Number.isSafeInteger(invoice.amount_remaining)||invoice.amount_remaining<=0)return null;
  sid=invoice.parent.subscription_details?.subscription;
 }
 if(!valid(sid,'sub_'))return null;
 const sub=await get('subscriptions/'+sid);
 if(!obj(sub,sid,'subscription')||!valid(sub.customer,'cus_'))return null;
 const billing=await db.prepare("SELECT b.workspace_id,b.provider_customer_id,b.provider_subscription_id,b.period_end,b.status,a.provider_session_id FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id WHERE b.provider_subscription_id=?").bind(sid).first();
 // Creation is not proof of payment; the initial payment handler is the
 // only workflow that can grant access.
 if(event.type==='customer.subscription.created')return {ignored:true,reason:'creation_not_payment'};
 if(!billing&&event.type==='customer.subscription.deleted'&&sub.status==='canceled'){
  const completed=await db.prepare("SELECT c.event_id FROM satisfaction_refund_completions c JOIN initial_subscription_activations i ON i.payment_id=c.payment_id JOIN checkout_attempts a ON a.id=i.attempt_id WHERE i.subscription_id=? AND i.customer_id=? AND substr(a.provider_session_id,1,8)='cs_live_'").bind(sid,sub.customer).first();
  if(completed)return {ignored:true,reason:'refund_cancellation_already_recorded'};
 }
 if(!billing||!local(billing.workspace_id)||!valid(billing.provider_session_id,'cs_live_')||billing.provider_customer_id!==sub.customer||billing.provider_subscription_id!==sid||!Number.isSafeInteger(billing.period_end))return null;
 if(billing.status==='cancelled'&&sub.status==='canceled'&&event.type==='customer.subscription.deleted')return {ignored:true,reason:'cancellation_already_recorded'};
 const base={eventId:event.id,workspaceId:billing.workspace_id,customerId:sub.customer,subscriptionId:sid,observedAt:event.created,paidPeriodEnd:billing.period_end};
 if(invoice){
  if(invoice.customer!==sub.customer||sub.latest_invoice!==invoice.id||!['active','past_due','unpaid'].includes(sub.status))return null;
  return {...base,kind:'payment_failed',status:sub.status,paymentStatus:'failed'};
 }
 if(event.type==='customer.subscription.deleted'){
  // A paid period is preserved. Early termination with a refund uses its
  // separately verified refund workflow, not an unsolicited deletion event.
  if(sub.status!=='canceled'||!Number.isSafeInteger(sub.ended_at)||sub.ended_at>event.created||event.created<billing.period_end)return null;
  return {...base,kind:'ended',status:'cancelled'};
 }
 const previous=event.data?.previous_attributes?.cancel_at_period_end,reported=event.data?.object?.cancel_at_period_end;
 if(typeof previous!=='boolean'||typeof reported!=='boolean'||previous===reported)return {ignored:true,reason:'unrelated_update'};
 if(sub.status!=='active')return null;
 if(sub.cancel_at_period_end!==reported)return {ignored:true,reason:'superseded_update'};
 return {...base,kind:reported?'cancel_scheduled':'cancel_reversed',status:'active',cancelAtPeriodEnd:reported};
}

// Not publicly routed. Signatures, production-only configuration and fixed
// live account identity precede all reconciliation; no provider writes occur.
export async function reconcileLiveLifecycleEvent({env,request,rawBody,signature,now,fetcher=fetch}){
 try{
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return fail('invalid_signature');
  if(!notices.has(event.type)&&!sessionEvents.has(event.type))return fail('unsupported_event');
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg)return fail('live_reconciliation_disabled');
  const prior=await cfg.db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(prior?.provider_event_id===event.id)return fail('already_applied');
  const get=await liveStripeReader({...cfg,fetcher});
  if(sessionEvents.has(event.type))return await reconcileLiveSessionTerminal({db:cfg.db,event,get,now});
  const snapshot=await readLiveNotice({db:cfg.db,event,get,now});
  if(snapshot?.ignored)return fail(snapshot.reason);
  if(!snapshot)return fail('reconciliation_required');
  return await applySubscriptionNotice(cfg.db,{snapshot,now});
 }catch{return fail('reconciliation_required');}
}
