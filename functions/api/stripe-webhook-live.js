import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {verifyStripeLiveEvent} from '../../server-preparation/stripe-webhook-signature.js';
import {liveWebhookConfig,liveStripeReader,reconcileLivePaidEvent} from '../../server-preparation/stripe-live-payment-reconciliation.js';
import {classifyLiveTaxEvent} from '../../server-preparation/stripe-live-tax-routing.js';
import {reconcileLiveTaxCheckoutExpiry} from '../../server-preparation/stripe-live-tax-checkout-expiry.js';
import {reconcileLiveTaxPaidEvent} from '../../server-preparation/stripe-live-tax-payment-reconciliation.js';
import {reconcileLiveTaxLifecycle,verifyLiveTaxRefundEvent} from '../../server-preparation/stripe-live-tax-lifecycle-refund.js';
import {reconcileLiveLifecycleEvent} from '../../server-preparation/stripe-live-lifecycle.js';
import {liveRiskEventTypes,reconcileLiveRiskEvent} from '../../server-preparation/stripe-live-risk.js';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const paid=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','invoice.paid']);
const lifecycle=new Set(['checkout.session.expired','checkout.session.async_payment_failed','invoice.payment_failed','customer.subscription.created','customer.subscription.updated','customer.subscription.deleted']);
const risk=new Set(liveRiskEventTypes);
const acknowledged=new Set(['already_applied','awaiting_payment','initial_invoice_ignored','creation_not_payment','unrelated_update','superseded_update','superseded_payment_failure','refund_cancellation_already_recorded','cancellation_already_recorded']);
export const liveWebhookEventTypes=Object.freeze([...paid,...lifecycle,...risk]);

async function boundedBody(request){
 if(!request.body)throw Error('Missing payload');
 const reader=request.body.getReader(),parts=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;
   if(total>1048576){await reader.cancel();throw Error('Oversize payload');}
   parts.push(value);
  }
 }finally{reader.releaseLock();}
 const body=new Uint8Array(total);let offset=0;
 for(const part of parts){body.set(part,offset);offset+=part.byteLength;}
 return body;
}

// Deployment alone cannot enable this route. Independent webhook gate allows
// existing sales to be reconciled even if checkout/registration is paused.
export async function onRequestPost({request,env}){
 if(env.LIVE_WEBHOOK_RECONCILIATION_ENABLED!=='true'||new URL(request.url).origin!==PUBLIC_ORIGIN)return reply({error:'Live webhook unavailable.'},503);
 const signature=request.headers.get('Stripe-Signature');
 if(!signature||signature.length>4096)return reply({error:'Invalid signature.'},400);
 let rawBody;
 try{rawBody=await boundedBody(request);}catch{return reply({error:'Invalid payload.'},400);}
 try{
  const now=Math.floor(Date.now()/1000);
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return reply({error:'Invalid signature or event.'},400);
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg)return reply({error:'Live webhook unavailable.'},503);
  // Both new tables must be present before enabling any reconciliation.
  // Query only schema, never mutate it on a webhook request.
  for(const sql of ['SELECT event_id FROM live_payment_risk_observations LIMIT 0','SELECT payment_id FROM live_payment_settlement_observations LIMIT 0']){
   const probe=await cfg.db.prepare(sql).all();
   if(probe?.success!==true||!Array.isArray(probe.results))return reply({error:'Live webhook unavailable.'},503);
  }
  const args={env,request,rawBody,signature,now};
  let result;
  const kind=await classifyLiveTaxEvent({db:cfg.db,event,getReader:()=>liveStripeReader(cfg),taxConfigured:env.LIVE_TAX_MODE==='stripe_automatic_exclusive'||env.LIVE_TAX_RECONCILIATION_ENABLED==='true'});
  if(kind==='blocked'||kind==='tax_pending')return reply({error:'Reconciliation required.'},503);
  if(kind==='tax_paid')result=await reconcileLiveTaxPaidEvent(args);
  else if(kind==='tax_expiry')result=await reconcileLiveTaxCheckoutExpiry(args);
  else if(kind==='tax_lifecycle')result=await reconcileLiveTaxLifecycle(args);
  else if(kind==='tax_refund'){
   // Only the independently gated draft observation may persist monetary
   // evidence. Authoritative accounting requires an independent receipt;
   // never fall back to the no-tax refund handler or acknowledge money alone.
   const refund=await verifyLiveTaxRefundEvent({...args,recordObservation:env.LIVE_TAX_REFUND_OBSERVATION_ENABLED==='true'});
   if(refund.verified===true&&refund.reason==='already_completed'&&refund.taxReportVerified===true)return reply({received:true});
   return reply({error:'Tax refund reconciliation required.'},503);
  }
  else if(kind==='tax_risk')result=await reconcileLiveRiskEvent(args);
  else if(kind!=='legacy')return reply({error:'Reconciliation required.'},503);
  else if(paid.has(event.type))result=await reconcileLivePaidEvent(args);
  else if(lifecycle.has(event.type))result=await reconcileLiveLifecycleEvent(args);
  else if(risk.has(event.type))result=await reconcileLiveRiskEvent(args);
  else return reply({error:'Unsupported live event; review endpoint configuration.'},503);
  if(result?.applied===true||acknowledged.has(result?.reason))return reply({received:true});
  return reply({error:'Reconciliation required.'},503);
 }catch{return reply({error:'Reconciliation required.'},503);}
}

