import {noTaxOnCheckout} from './stripe-no-tax.js';
import {PUBLIC_ORIGIN} from './public-registration.js';
import {verifiedLivePricePolicy} from './stripe-live-preflight.js';
import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {verifyLiveStripeInvoicePayment} from './stripe-initial-payment.js';
import {applyInitialSubscription} from './subscription-activation.js';
import {applyRenewal} from './subscription-renewal.js';

const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const validLocal=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const obj=(o,id,type)=>o?.object===type&&o.id===id&&o.livemode===true;
const initialTypes=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded']);
const fail=reason=>({applied:false,reason});

// Independent from admission and checkout switches: already-paid members
// must be reconciled even if new registration and new charges are paused.
export async function liveWebhookConfig(request,env){
 if(env.LIVE_WEBHOOK_RECONCILIATION_ENABLED!=='true'||new URL(request.url).origin!==PUBLIC_ORIGIN||!env.DB||!/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')||!valid(env.STRIPE_LIVE_ACCOUNT_ID,'acct_')||!/^whsec_[A-Za-z0-9_]+$/.test(env.STRIPE_LIVE_WEBHOOK_SECRET??''))return null;
 try{
  const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return null;
 }catch{return null;}
 return {db:env.DB,secret:env.STRIPE_LIVE_RESTRICTED_KEY,accountId:env.STRIPE_LIVE_ACCOUNT_ID};
}

export async function liveStripeReader({secret,accountId,fetcher=fetch}){
 if(!/^rk_live_[A-Za-z0-9_]{16,}$/.test(secret??'')||!valid(accountId,'acct_'))throw Error('Live verification unavailable');
 async function get(path){
  // Callers only supply validated, fixed resource paths; no arbitrary URLs.
  if(path!=='account'&&!/^(checkout\/sessions\/cs_live_|subscriptions\/sub_|invoices\/in_|payment_intents\/pi_|charges\/ch_|refunds\/re_|disputes\/du_|radar\/early_fraud_warnings\/issfr_|balance_transactions\/txn_)[A-Za-z0-9_]+$/.test(path)&&!/^invoice_payments\?invoice=in_[A-Za-z0-9_]+&limit=2&status=paid$/.test(path))throw Error('Invalid live provider path');
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2026-12-16.endive'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Live provider reconciliation required');
  return r.json();
 }
 const account=await get('account');
 if(account?.object!=='account'||account.id!==accountId||account.livemode===false)throw Error('Unexpected Stripe account');
 return get;
}

// Reconstruct a paid initial subscription using the durable Checkout session
// as the local ownership boundary, not metadata claiming a workspace.
export async function readLiveInitialPayment({db,event,get,policy}){
 const id=event?.data?.object?.id;
 if(event?.livemode!==true||!initialTypes.has(event.type)||!valid(event.id,'evt_')||!valid(id,'cs_live_'))return null;
 const attempt=await db.prepare("SELECT id,workspace_id,state,plan_key,provider_price_id,amount_minor,provider_session_id FROM checkout_attempts WHERE provider_session_id=?").bind(id).first();
 if(!attempt||!validLocal(attempt.id)||!validLocal(attempt.workspace_id)||attempt.provider_session_id!==id||!['open','completed'].includes(attempt.state))return null;
 const p=verifiedLivePricePolicy(policy)?.find(p=>p.plan===attempt.plan_key);
 if(!p||attempt.provider_price_id!==p.providerPriceId||attempt.amount_minor!==p.amountMinor)return null;
 const s=await get('checkout/sessions/'+id);
 if(!noTaxOnCheckout(s)||!obj(s,id,'checkout.session')||s.mode!=='subscription'||s.status!=='complete'||s.currency!=='usd'||s.client_reference_id!==attempt.id||s.metadata?.checkout_id!==attempt.id||s.metadata?.purpose!=='subscription'||s.amount_total!==p.amountMinor||s.amount_subtotal!==p.amountMinor)return null;
 if(s.payment_status==='unpaid'&&event.type==='checkout.session.completed')return {pending:true};
 if(s.payment_status!=='paid'||!valid(s.customer,'cus_')||!valid(s.subscription,'sub_')||!valid(s.invoice,'in_'))return null;
 const [sub,inv]=await Promise.all([get('subscriptions/'+s.subscription),get('invoices/'+s.invoice)]);
 if(!obj(sub,s.subscription,'subscription')||sub.metadata?.checkout_id!==attempt.id||sub.metadata?.purpose!=='subscription')return null;
 const verified=await verifyLiveStripeInvoicePayment({get,sub,inv,invoiceId:s.invoice,customerId:s.customer,billingReason:'subscription_create'});
 if(!verified||verified.priceId!==p.providerPriceId||verified.amountPaidMinor!==p.amountMinor)return null;
 return {eventId:event.id,checkoutId:attempt.id,sessionId:id,workspaceId:attempt.workspace_id,customerId:s.customer,subscriptionId:sub.id,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:true,quantity:1,currency:'USD',interval:'month',...verified};
}

// Renewal ownership is mapped from the first-class subscription ID already
// associated with the local billing account and original live Checkout.
export async function readLiveRenewal({db,event,get}){
 const id=event?.data?.object?.id;
 if(event?.livemode!==true||event.type!=='invoice.paid'||!valid(event.id,'evt_')||!valid(id,'in_'))return null;
 const inv=await get('invoices/'+id);
 if(!obj(inv,id,'invoice'))return null;
 if(inv.billing_reason==='subscription_create')return {ignored:true};
 const sid=inv.parent?.subscription_details?.subscription,cid=inv.customer;
 if(inv.billing_reason!=='subscription_cycle'||inv.parent?.type!=='subscription_details'||!valid(sid,'sub_')||!valid(cid,'cus_'))return null;
 const billing=await db.prepare("SELECT b.workspace_id,b.provider_customer_id,b.provider_subscription_id,b.plan_key,a.provider_price_id,a.amount_minor,a.provider_session_id FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id WHERE b.provider_subscription_id=?").bind(sid).first();
 if(!billing||!validLocal(billing.workspace_id)||billing.provider_customer_id!==cid||billing.provider_subscription_id!==sid||!valid(billing.provider_session_id,'cs_live_')||!['business','business_plus'].includes(billing.plan_key))return null;
 const sub=await get('subscriptions/'+sid);
 if(!obj(sub,sid,'subscription'))return null;
 const verified=await verifyLiveStripeInvoicePayment({get,sub,inv,invoiceId:id,customerId:cid,billingReason:'subscription_cycle'});
 if(!verified||verified.priceId!==billing.provider_price_id||verified.amountPaidMinor!==billing.amount_minor)return null;
 return {eventId:event.id,workspaceId:billing.workspace_id,customerId:cid,subscriptionId:sid,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:false,quantity:1,currency:'USD',interval:'month',...verified};
}

// No route is exposed yet: risk, failed payment, cancellation and other
// lifecycle event handling is mandatory before a public webhook is enabled.
export async function reconcileLivePaidEvent({env,request,rawBody,signature,now,fetcher=fetch}){
 try{
  // Verify signature before any provider or database access.
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return fail('invalid_signature');
  if(!initialTypes.has(event.type)&&event.type!=='invoice.paid')return fail('unsupported_event');
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg)return fail('live_reconciliation_disabled');
  const prior=await cfg.db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(prior?.provider_event_id===event.id)return fail('already_applied');
  const get=await liveStripeReader({...cfg,fetcher});
  if(initialTypes.has(event.type)){
   const raw=env.LIVE_SUBSCRIPTION_POLICY;
   const prices=verifiedLivePricePolicy(raw);
   if(!prices)return fail('reconciliation_required');
   const snapshot=await readLiveInitialPayment({db:cfg.db,event,get,policy:raw});
   if(snapshot?.pending)return fail('awaiting_payment');
   if(!snapshot)return fail('reconciliation_required');
   const policy={enabled:true,currency:'USD',interval:'month',prices:Object.fromEntries(prices.map(p=>[p.plan,p]))};
   return await applyInitialSubscription(cfg.db,{snapshot,policy,now});
  }
  const snapshot=await readLiveRenewal({db:cfg.db,event,get});
  if(snapshot?.ignored)return fail('initial_invoice_ignored');
  if(!snapshot)return fail('reconciliation_required');
  return await applyRenewal(cfg.db,{snapshot,now});
 }catch{return fail('reconciliation_required');}
}


