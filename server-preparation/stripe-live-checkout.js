import {noTaxOnCheckout} from './stripe-no-tax.js';
import {PUBLIC_ORIGIN} from './public-registration.js';
import {verifiedLivePricePolicy,inspectLiveSubscriptionReadiness} from './stripe-live-preflight.js';

const validId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const liveSession=v=>typeof v==='string'&&/^cs_live_[A-Za-z0-9_]{1,192}$/.test(v);
const liveAPI='https://api.stripe.com/v1/checkout/sessions';

// Deploying this adapter does not enable checkout. The guarded caller must
// authenticate the workspace owner, reserve the
// checkout durably and record the result or its uncertainty exactly once.
export function verifiedLiveCheckoutUrl(value,id){
 if(typeof value!=='string'||!liveSession(id))throw Error('Unexpected live checkout URL');
 const u=new URL(value);
 if(u.origin!=='https://checkout.stripe.com'||u.username||u.password||!['/c/pay/'+id,'/g/pay/'+id].includes(u.pathname))throw Error('Unexpected live checkout URL');
 return value;
}

export async function prepareLiveSubscriptionCheckout({env,request,reservation,workspace,fetcher=fetch}){
 // No live POST is permitted before operational release gates are explicitly
 // configured. Tax-inclusive/exclusive collection is a separate reviewed path.
 if(env.LIVE_CHECKOUT_ENABLED!=='true'||env.LIVE_WEBHOOK_RECONCILIATION_ENABLED!=='true'||env.LIVE_REFUND_RESERVE_VERIFIED!=='true'||env.LIVE_TAX_MODE!=='reviewed_no_collection')throw Error('Live checkout unavailable');
 const prices=verifiedLivePricePolicy(env.LIVE_SUBSCRIPTION_POLICY);
 const p=reservation?.price,attempt=reservation?.attemptId;
 const approved=prices?.find(x=>x.plan===p?.plan);
 if(!approved||reservation?.allowed!==true||!validId(workspace)||!validId(attempt)||reservation.idempotencyKey!=='businesscheck/checkout/'+attempt||p.providerPriceId!==approved.providerPriceId||p.amountMinor!==approved.amountMinor||p.currency!=='USD'||p.interval!=='month')throw Error('Invalid checkout reservation');
 const customer=reservation.providerCustomerId;
 if(customer!=null&&(!validId(customer)||!customer.startsWith('cus_')))throw Error('Invalid reserved customer');
 const preflight=await inspectLiveSubscriptionReadiness({env,request,fetcher});
 if(!preflight.ready)throw Error('Live catalog unavailable');
 const body=new URLSearchParams({
  mode:'subscription',success_url:PUBLIC_ORIGIN+'/account.html',cancel_url:PUBLIC_ORIGIN+'/account.html',
  'line_items[0][price]':approved.providerPriceId,'line_items[0][quantity]':'1',
  'adaptive_pricing[enabled]':'false','automatic_tax[enabled]':'false',allow_promotion_codes:'false',
  integration_identifier:'businesscheck_checkout_qvxtmfrz',
  client_reference_id:attempt,'metadata[checkout_id]':attempt,'metadata[purpose]':'subscription',
  'subscription_data[metadata][checkout_id]':attempt,'subscription_data[metadata][purpose]':'subscription'
 });
 if(customer!=null)body.set('customer',customer);
 // A successful response means a hosted session was created, not a payment.
 // Never retry an ambiguous POST with a new idempotency key. The caller owns
 // durable reservation/reconciliation. The returned closure is single-use.
 let attempted=false;
 return async()=>{
  if(attempted)throw Error('Checkout already attempted');
  attempted=true;
  const response=await fetcher(liveAPI,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':reservation.idempotencyKey},body:body.toString(),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Checkout requires reconciliation');
  const s=await response.json();
  if(!noTaxOnCheckout(s)||s.object!=='checkout.session'||s.livemode!==true||s.status!=='open'||s.mode!=='subscription'||s.client_reference_id!==attempt||s.metadata?.checkout_id!==attempt||s.metadata?.purpose!=='subscription'||s.amount_subtotal!==approved.amountMinor||s.amount_total!==approved.amountMinor||s.currency!=='usd'||(customer!=null&&s.customer!==customer)||!liveSession(s.id))throw Error('Checkout requires reconciliation');
  return {sessionId:s.id,url:verifiedLiveCheckoutUrl(s.url,s.id)};
 };
}

