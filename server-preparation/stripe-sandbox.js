import {sandboxReturnUrl} from './stripe-return-url.js';
// Sandbox-only Stripe Checkout adapter. No live keys or browser credentials.
// API reference: https://docs.stripe.com/api/checkout/sessions/create?api-version=2025-08-27.basil
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const root='https://api.stripe.com/v1/';

export function createStripeSandbox({secret,enabled,origin,fetcher=fetch}){
 if(enabled!==true||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||typeof fetcher!=='function')throw Error('Stripe sandbox unavailable');
 const returnUrl=sandboxReturnUrl(origin);
 async function request(path,body,key){
  const response=await fetcher(root+path,{method:body?'POST':'GET',redirect:'error',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil',...(body?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key}:{})},...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Stripe sandbox request requires reconciliation');
  const data=await response.json();
  if(data.livemode!==false)throw Error('Unexpected Stripe mode');
  return data;
 }
 async function createSubscriptionCheckout({reservation,workspace}){
  const p=reservation?.price,attempt=reservation?.attemptId;
  if(reservation?.allowed!==true||!validId(workspace)||!validId(attempt)||reservation.idempotencyKey!=='businesscheck/checkout/'+attempt||!p||!['professional','business','business_plus'].includes(p.plan)||!validId(p.providerPriceId)||!p.providerPriceId.startsWith('price_')||!Number.isSafeInteger(p.amountMinor)||p.amountMinor<=0||p.currency!=='USD'||p.interval!=='month')throw Error('Invalid reserved checkout');
  const price=await request('prices/'+p.providerPriceId);
  if(price.id!==p.providerPriceId||price.object!=='price'||price.active!==true||price.type!=='recurring'||price.currency!=='usd'||price.unit_amount!==p.amountMinor||price.recurring?.interval!=='month'||price.recurring?.interval_count!==1||price.recurring?.usage_type!=='licensed'||price.billing_scheme!=='per_unit'||price.transform_quantity!=null||price.recurring?.trial_period_days!=null)throw Error('Stripe price does not match approved plan');
  const body=new URLSearchParams({mode:'subscription',success_url:returnUrl,cancel_url:returnUrl,'line_items[0][price]':p.providerPriceId,'line_items[0][quantity]':'1','payment_method_types[0]':'card','adaptive_pricing[enabled]':'false','automatic_tax[enabled]':'false',allow_promotion_codes:'false',client_reference_id:attempt,'metadata[checkout_id]':attempt,'metadata[workspace_id]':workspace,'metadata[purpose]':'subscription','subscription_data[metadata][checkout_id]':attempt,'subscription_data[metadata][workspace_id]':workspace,'subscription_data[metadata][purpose]':'subscription'});
  if(reservation.providerCustomerId!=null){
   if(!validId(reservation.providerCustomerId)||!reservation.providerCustomerId.startsWith('cus_'))throw Error('Invalid Stripe customer');
   body.set('customer',reservation.providerCustomerId);
  }
  const session=await request('checkout/sessions',body,reservation.idempotencyKey);
  if(session.object!=='checkout.session'||session.status!=='open'||session.mode!=='subscription'||session.client_reference_id!==attempt||session.metadata?.workspace_id!==workspace||session.amount_total!==p.amountMinor||session.currency!=='usd'||typeof session.id!=='string'||!/^cs_test_[A-Za-z0-9_]{1,192}$/.test(session.id)||typeof session.url!=='string')throw Error('Unexpected checkout session; reconcile before retry');
  const url=new URL(session.url);
  if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||!url.pathname.startsWith('/c/pay/'+session.id))throw Error('Unexpected checkout URL');
  return {sessionId:session.id,url:session.url};
 }
 return {createSubscriptionCheckout};
}
