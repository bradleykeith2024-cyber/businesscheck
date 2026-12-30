import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {liveBillingReply as reply,readBillingJson,validBillingId} from '../../server-preparation/live-billing-access.js';
import {liveCheckoutContext,eligibleLiveCheckout} from '../../server-preparation/live-checkout-context.js';
import {reserveCheckout,recordCheckoutCreation} from '../../server-preparation/checkout-attempts.js';
import {prepareLiveSubscriptionCheckout} from '../../server-preparation/stripe-live-checkout.js';
import {takeRateSlot} from '../../server-preparation/rate-limit.js';
import {createLiveKyTaxCheckout} from '../../server-preparation/stripe-live-ky-reservation.js';

const now=()=>Math.floor(Date.now()/1000);

// Requests create only a Stripe-hosted checkout session, never confirm
// payment or grant entitlement. The signed reconciliation endpoint owns that.
export async function onRequestPost({request,env}){
 try{
  if(env.LIVE_TAX_MODE==='stripe_automatic_exclusive'){
   const cfg=await liveCheckoutContext(env,request,{taxMode:'stripe_automatic_exclusive'});
   if(!cfg)return reply({error:'Live checkout unavailable.'},503);
   if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
   const account=await authenticatedAccount(cfg.db,request,now());
   if(!account)return reply({error:'Unauthorized.'},401);
   let body;try{body=await readBillingJson(request);}catch{return reply({error:'Invalid request.'},400);}
   const {workspace,plan,confirmation,billingAddress}=body;
   if(!validBillingId(workspace)||!['business','business_plus'].includes(plan)||confirmation!=='START PAID SUBSCRIPTION'||
    !billingAddress||typeof billingAddress!=='object'||Array.isArray(billingAddress)||Object.keys(body).some(k=>!['workspace','plan','confirmation','billingAddress'].includes(k)))return reply({error:'Invalid Kentucky checkout request.'},400);
   const rate=await takeRateSlot(cfg.db,'live-checkout:'+account,now(),300,5);
   if(!rate.allowed)return reply({error:'Please wait before trying checkout again.'},429);
   const result=await createLiveKyTaxCheckout({env,request,workspace,plan,billingAddress,confirmation});
   return result.created?reply({checkoutCreated:true,url:result.url}):reply({error:result.reason==='reconciliation_required'?'Checkout requires reconciliation.':'Kentucky billing verification or checkout unavailable.'},503);
  }
  const cfg=await liveCheckoutContext(env,request);
  if(!cfg)return reply({error:'Live checkout unavailable.'},503);
  if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
  const account=await authenticatedAccount(cfg.db,request,now());
  if(!account)return reply({error:'Unauthorized.'},401);
  let body;try{body=await readBillingJson(request);}catch{return reply({error:'Invalid request.'},400);}
  const {workspace,plan,confirmation}=body;
  if(!validBillingId(workspace)||!['business','business_plus'].includes(plan)||confirmation!=='START PAID SUBSCRIPTION'||Object.keys(body).some(k=>!['workspace','plan','confirmation'].includes(k)))return reply({error:'Invalid checkout request.'},400);
  const first=await eligibleLiveCheckout(cfg,{account,workspace,plan,now:now()});
  if(!first)return reply({error:'Checkout unavailable for this business.'},409);
  const rate=await takeRateSlot(cfg.db,'live-checkout:'+account,now(),300,5);
  if(!rate.allowed)return reply({error:'Please wait before trying checkout again.'},429);
  const reservation=await reserveCheckout(cfg.db,{account,workspace,plan,policy:cfg.policy,now:now()});
  if(!reservation.allowed)return reply({error:'Checkout unavailable or already pending.'},409);
  const record=(state,sessionId=null)=>recordCheckoutCreation(cfg.db,{id:reservation.attemptId,state,sessionId,now:now()});
  let execute;
  try{
   if(reservation.providerCustomerId!==first.providerCustomerId)throw Error('Customer changed');
   execute=await prepareLiveSubscriptionCheckout({env,request,reservation,workspace});
   // Preflight performs reads only. Recheck the current durable reservation,
   // account/session, owner, restrictions, customer and seat capacity after
   // the remote reads and before any provider POST.
   const current=await eligibleLiveCheckout(cfg,{account,workspace,plan,now:now()});
   const reserved=await cfg.db.prepare('SELECT id,state,workspace_id,account_id,plan_key,provider_price_id,amount_minor FROM checkout_attempts WHERE id=?').bind(reservation.attemptId).first();
   if(await authenticatedAccount(cfg.db,request,now())!==account||!current||current.providerCustomerId!==reservation.providerCustomerId||
    reserved?.state!=='creating'||reserved.id!==reservation.attemptId||reserved.workspace_id!==workspace||reserved.account_id!==account||
    reserved.plan_key!==plan||reserved.provider_price_id!==reservation.price.providerPriceId||reserved.amount_minor!==reservation.price.amountMinor)throw Error('Checkout access changed');
  }catch{
   // No provider creation has been attempted. Only a confirmed state update
   // can release this reservation.
   try{if(await record('failed'))return reply({error:'Checkout configuration or access unavailable.'},503);}catch{}
   return reply({error:'Checkout requires reconciliation.'},503);
  }
  try{
   const result=await execute();
   if(!await record('open',result.sessionId))throw Error('Checkout reservation changed');
   return reply({checkoutCreated:true,url:result.url});
  }catch{
   // Lost/ambiguous provider or local write response: keep a duplicate
   // checkout blocked. Do not return a URL or attempt another provider POST.
   try{await record('uncertain');}catch{}
   return reply({error:'Checkout requires reconciliation.'},503);
  }
 }catch{return reply({error:'Live checkout unavailable.'},503);}
}

