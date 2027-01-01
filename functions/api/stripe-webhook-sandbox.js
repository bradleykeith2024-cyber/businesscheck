import {taxSandboxRouteConfig,taxSandboxSchema,taxEventKind} from '../../server-preparation/stripe-tax-sandbox-routing.js';
import {reconcileTaxSandboxEvent,reconcileTaxSandboxClockRenewal} from '../../server-preparation/stripe-tax-sandbox-reconciliation.js';
import {reconcileTaxSandboxLifecycle} from '../../server-preparation/stripe-tax-sandbox-lifecycle.js';
import {reconcileTaxSandboxRefund} from '../../server-preparation/stripe-tax-sandbox-refund.js';
import {reconcileStripeDispute} from '../../server-preparation/stripe-disputes.js';
import {reconcileStripeExpiry} from '../../server-preparation/stripe-expiry.js';
import {sandboxWebhookConfig} from '../../server-preparation/sandbox-access.js';
import {verifyStripeSandboxEvent,verifyStripeSandboxClockEvent} from '../../server-preparation/stripe-webhook-signature.js';
import {checkedSandboxRenewalClockConfig,bindingForSandboxClockEvent} from '../../server-preparation/stripe-tax-sandbox-renewal-clock.js';
import {reconcileInitialStripeEvent} from '../../server-preparation/stripe-initial-payment.js';
import {reconcileStripeRenewal} from '../../server-preparation/stripe-renewal.js';
import {reconcileStripeNotice} from '../../server-preparation/stripe-subscription-notices.js';
import {reconcileStripeSatisfactionRefund} from '../../server-preparation/stripe-refunds.js';
import {reconcileStripeTip} from '../../server-preparation/stripe-tips.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function boundedBody(request){
 if(!request.body)throw Error('Missing body');
 const reader=request.body.getReader(),parts=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>1048576){await reader.cancel();throw Error('Body too large');}
   parts.push(value);
  }
 }finally{reader.releaseLock();}
 const raw=new Uint8Array(total);let offset=0;
 for(const part of parts){raw.set(part,offset);offset+=part.byteLength;}
 return raw;
}
export async function onRequestPost({request,env}){
 const cfg=await sandboxWebhookConfig(request,env),webhookSecret=env.STRIPE_TEST_WEBHOOK_SECRET;
 if(!cfg||typeof webhookSecret!=='string'||!/^whsec_[A-Za-z0-9_]+$/.test(webhookSecret))return reply({error:'Sandbox webhook unavailable.'},503);
 const signature=request.headers.get('Stripe-Signature');
 if(!signature||signature.length>4096)return reply({error:'Invalid signature.'},400);
 let rawBody;
 try{rawBody=await boundedBody(request);}catch{return reply({error:'Invalid payload.'},400);}
 try{
  const now=Math.floor(Date.now()/1000);
  const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
  const args={db:cfg.db,rawBody,signature,webhookSecret,secret:cfg.secret,enabled:true,now};
  // An exact clock-linked renewal has a separate sandbox-only route with
  // checkout paused. No other event may use provider logical time.
  const clockBindings=checkedSandboxRenewalClockConfig(env,cfg.origin,now);
  if(clockBindings){
   const candidate=event??await verifyStripeSandboxClockEvent({rawBody,signature,secret:webhookSecret,now});
   if(bindingForSandboxClockEvent(candidate,clockBindings)){
    const tc=taxSandboxRouteConfig(env);
    if(!tc||await taxSandboxSchema(cfg.db)!=='installed')return reply({error:'Tax reconciliation required.'},503);
    const result=await reconcileTaxSandboxClockRenewal({...args,...tc,origin:cfg.origin,clockBindings});
    if(result.applied||result.reason==='already_applied')return reply({received:true});
    return reply({error:'Tax renewal simulation requires reconciliation.'},503);
   }
  }
  if(!event)return reply({error:'Invalid signature or event.'},400);
  // Confirm exact event replay before retrieving mutable provider state.
  const prior=await cfg.db.prepare("SELECT provider_event_id FROM billing_events WHERE provider_event_id=?").bind(event.id).first();
  if(prior)return reply({received:true,replayed:true});
  let result;
  const schema=await taxSandboxSchema(cfg.db),kind=await taxEventKind(cfg.db,event,schema);
  if(kind!=='legacy'){
   const tc=taxSandboxRouteConfig(env);
   if(kind==='blocked'||!tc||schema!=='installed')return reply({error:'Tax reconciliation required.'},503);
   const taxArgs={...args,...tc,origin:cfg.origin};
   if(kind==='refund'){
    if(event.data.object.status!=='succeeded')return reply({received:true,ignored:true});
    const observation=await reconcileTaxSandboxRefund({...taxArgs,recordObservation:true});
    return observation.verified===true?reply({received:true,taxReportPending:true}):reply({error:'Tax refund reconciliation required.'},503);
   }
   if(kind==='lifecycle')result=await reconcileTaxSandboxLifecycle({...taxArgs,event});
   else result=await reconcileTaxSandboxEvent(taxArgs);
   if(result.applied||result.reason==='already_applied')return reply({received:true});
   if(['initial_invoice_ignored','awaiting_payment','unrelated_update','refund_tax_report_pending','refund_cancellation_already_recorded'].includes(result.reason))return reply({received:true,ignored:true});
   return reply({error:'Tax reconciliation required.'},503);
  }
  switch(event.type){
   case 'checkout.session.completed':{
    const session=event.data.object;
    if(session.mode==='subscription'&&session.metadata?.purpose==='subscription'){
     let policy;try{policy=JSON.parse(env.PAYMENT_SANDBOX_POLICY||'null');}catch{return reply({error:'Reconciliation required.'},503);}
     if(!policy)return reply({error:'Reconciliation required.'},503);
     result=await reconcileInitialStripeEvent({...args,policy});
    }else if(session.mode==='payment'&&session.metadata?.purpose==='tip'){
     // Reconcile existing payments even if new tip creation has been disabled.
     result=await reconcileStripeTip(args);
    }else{return reply({error:'Checkout requires reconciliation.'},503);}
    break;
   }
   case 'checkout.session.expired':result=await reconcileStripeExpiry(args);break;
   case 'invoice.paid':result=await reconcileStripeRenewal(args);break;
   case 'invoice.payment_failed':
   case 'customer.subscription.updated':
   case 'customer.subscription.deleted':result=await reconcileStripeNotice(args);break;
   case 'charge.dispute.created':
   case 'charge.dispute.updated':
   case 'charge.dispute.closed':
   case 'charge.dispute.funds_withdrawn':
   case 'charge.dispute.funds_reinstated':result=await reconcileStripeDispute(args);break;
   case 'refund.created':
   case 'refund.updated':result=await reconcileStripeSatisfactionRefund(args);break;
   default:return reply({received:true,ignored:true});
  }
  if(result.applied||result.reason==='already_applied')return reply({received:true});
  if(['initial_invoice_ignored','unrelated_update','refund_not_completed','refund_cancellation_already_recorded'].includes(result.reason))return reply({received:true,ignored:true});
  // Keep retryable failures visible; never acknowledge unrecorded payments
  // as processed. Manual reconciliation is still necessary for stale events.
  return reply({error:'Reconciliation required.'},503);
 }catch{return reply({error:'Reconciliation required.'},503);}
}
