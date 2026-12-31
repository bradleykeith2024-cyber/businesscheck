import {checkoutPlans,checkoutPrice,newCheckoutPlans} from './checkout-gate.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {sandboxReturnUrl,verifiedHostedCheckoutUrl} from './stripe-return-url.js';
// Sandbox-only Stripe Checkout adapter. No live keys or browser credentials.
// API reference: https://docs.stripe.com/api/checkout/sessions/create?api-version=2025-08-27.basil
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const root='https://api.stripe.com/v1/';
const validPrice=p=>p&&['professional','business','business_plus'].includes(p.plan)&&typeof p.providerPriceId==='string'&&/^price_[A-Za-z0-9_]{1,122}$/.test(p.providerPriceId)&&!p.providerPriceId.includes('REPLACE')&&Number.isSafeInteger(p.amountMinor)&&p.amountMinor>0&&p.currency==='USD'&&p.interval==='month';
// Validate the whole declared price map, not just the selected plan. A single
// sandbox plan is valid; ambiguous, unknown or malformed entries fail closed.
export function stripeSandboxPrices(policy){
 if(!policy?.prices||typeof policy.prices!=='object'||Array.isArray(policy.prices))return null;
 const keys=Object.keys(policy.prices);
 if(!keys.length||keys.some(key=>!checkoutPlans.includes(key)))return null;
 const prices=checkoutPlans.filter(key=>Object.hasOwn(policy.prices,key)).map(key=>checkoutPrice(policy,key));
 if(!prices.every(validPrice)||new Set(prices.map(p=>p.providerPriceId)).size!==prices.length)return null;
 return prices;
}
class StripeRequestError extends Error{
 constructor(status){super('Stripe sandbox request failed');this.status=status;}
}

export function createStripeSandbox({secret,enabled,origin,fetcher=fetch}){
 if(enabled!==true||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||typeof fetcher!=='function')throw Error('Stripe sandbox unavailable');
 const returnUrl=sandboxReturnUrl(origin);
 // Do not follow redirects carrying Stripe credentials. Use manual mode for
 // Cloudflare compatibility dates before 2026-12-22; non-2xx is rejected below.
 async function request(path,body,key){
  const response=await fetcher(root+path,{method:body?'POST':'GET',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil',...(body?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key}:{})},...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new StripeRequestError(response.status);
  const data=await response.json();
  if(data.livemode!==false)throw Error('Unexpected Stripe mode');
  return data;
 }
 // A read-only check: report fixed diagnostics, never raw Stripe errors,
 // credentials, price identifiers, response bodies, or customer information.
 async function inspectSubscriptionPrice(p){
  if(!validPrice(p))return 'invalid_policy';
  let price;
  try{price=await request('prices/'+p.providerPriceId);}
  catch(error){
   if(error instanceof StripeRequestError){
    if([401,403].includes(error.status))return 'credentials_rejected';
    if(error.status===404)return 'price_not_found';
    if(error.status===429)return 'provider_rate_limited';
   }
   return 'provider_read_failed';
  }
  if(price.id!==p.providerPriceId||price.object!=='price'||price.active!==true||price.type!=='recurring'||price.currency!=='usd'||price.unit_amount!==p.amountMinor||price.recurring?.interval!=='month'||price.recurring?.interval_count!==1||price.recurring?.usage_type!=='licensed'||price.billing_scheme!=='per_unit'||price.transform_quantity!=null||price.recurring?.trial_period_days!=null)return 'price_mismatch';
  return 'verified';
 }
 // Preparing a checkout never sends a mutating request. The returned function
 // is the explicit boundary after which an unknown result is uncertain.
 async function prepareSubscriptionCheckout({reservation,workspace}){
  const p=reservation?.price,attempt=reservation?.attemptId;
  if(reservation?.allowed!==true||!validId(workspace)||!validId(attempt)||reservation.idempotencyKey!=='businesscheck/checkout/'+attempt||!validPrice(p)||!newCheckoutPlans.includes(p.plan)||!isLaunchSubscriptionPrice(p.plan,p.amountMinor))throw Error('Invalid reserved checkout');
  if(await inspectSubscriptionPrice(p)!=='verified')throw Error('Stripe price preflight failed');
  const body=new URLSearchParams({mode:'subscription',success_url:returnUrl,cancel_url:returnUrl,'line_items[0][price]':p.providerPriceId,'line_items[0][quantity]':'1','payment_method_types[0]':'card','adaptive_pricing[enabled]':'false','automatic_tax[enabled]':'false',allow_promotion_codes:'false',client_reference_id:attempt,'metadata[checkout_id]':attempt,'metadata[workspace_id]':workspace,'metadata[purpose]':'subscription','subscription_data[metadata][checkout_id]':attempt,'subscription_data[metadata][workspace_id]':workspace,'subscription_data[metadata][purpose]':'subscription'});
  if(reservation.providerCustomerId!=null){
   if(!validId(reservation.providerCustomerId)||!reservation.providerCustomerId.startsWith('cus_'))throw Error('Invalid Stripe customer');
   body.set('customer',reservation.providerCustomerId);
  }
  return async()=>{
   const session=await request('checkout/sessions',body,reservation.idempotencyKey);
   if(session.object!=='checkout.session'||session.status!=='open'||session.mode!=='subscription'||session.client_reference_id!==attempt||session.metadata?.workspace_id!==workspace||session.amount_total!==p.amountMinor||session.currency!=='usd'||typeof session.id!=='string'||!/^cs_test_[A-Za-z0-9_]{1,192}$/.test(session.id)||typeof session.url!=='string')throw Error('Unexpected checkout session; reconcile before retry');
   return {sessionId:session.id,url:verifiedHostedCheckoutUrl(session.url,session.id)};
  };
 }
 async function createSubscriptionCheckout(args){return (await prepareSubscriptionCheckout(args))();}
 return {createSubscriptionCheckout,prepareSubscriptionCheckout,inspectSubscriptionPrice};
}
