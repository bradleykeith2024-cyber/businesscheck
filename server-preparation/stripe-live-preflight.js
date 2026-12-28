import {PUBLIC_ORIGIN,publicCustomerAccessAvailable} from './public-registration.js';

// Read-only release checks for the live Stripe catalog. This module cannot
// create a customer, Checkout session, subscription, refund or transfer.
const plans=Object.freeze({professional:1500,business:3900,business_plus:7900});
const priceId=/^price_[A-Za-z0-9_]{1,122}$/;
const accountId=/^acct_[A-Za-z0-9]{1,64}$/;
const liveRestrictedKey=/^rk_live_[A-Za-z0-9_]{16,}$/;
const api='https://api.stripe.com/v1/';
export function verifiedLivePricePolicy(raw){
 let policy;try{policy=typeof raw==='string'?JSON.parse(raw):raw;}catch{return null;}
 if(!policy||policy.currency!=='USD'||policy.interval!=='month'||!policy.prices||Array.isArray(policy.prices)||typeof policy.prices!=='object')return null;
 const keys=Object.keys(policy.prices);
 if(keys.length!==Object.keys(plans).length||keys.some(k=>!Object.hasOwn(plans,k)))return null;
 const out=Object.keys(plans).map(plan=>{
  const p=policy.prices[plan];
  if(!p||p.amountMinor!==plans[plan]||typeof p.providerPriceId!=='string'||!priceId.test(p.providerPriceId)||p.providerPriceId.includes('REPLACE'))return null;
  return {plan,amountMinor:plans[plan],providerPriceId:p.providerPriceId};
 });
 return out.every(Boolean)&&new Set(out.map(p=>p.providerPriceId)).size===out.length?out:null;
}

export async function inspectLiveSubscriptionReadiness({env,request,fetcher=fetch}){
 // No sandbox credential, test key, preview origin, or staging DB may pass.
 if(new URL(request.url).origin!==PUBLIC_ORIGIN||env.LIVE_BILLING_PREFLIGHT_ENABLED!=='true'||typeof fetcher!=='function'||!await publicCustomerAccessAvailable(env,request))return {ready:false,reason:'production_access_unavailable'};
 const secret=env.STRIPE_LIVE_RESTRICTED_KEY,expected=env.STRIPE_LIVE_ACCOUNT_ID;
 const prices=verifiedLivePricePolicy(env.LIVE_SUBSCRIPTION_POLICY);
 if(typeof secret!=='string'||!liveRestrictedKey.test(secret)||typeof expected!=='string'||!accountId.test(expected)||!prices)return {ready:false,reason:'configuration_unavailable'};
 // Fixed host and path allowlist. Never follow redirects or return raw provider
 // errors, identifiers, secrets, account details, or customer records.
 async function get(path){
  const response=await fetcher(api+path,{method:'GET',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Provider read failed');
  return response.json();
 }
 try{
  const a=await get('account');
  if(a.object!=='account'||a.id!==expected||a.charges_enabled!==true||a.payouts_enabled!==true||a.details_submitted!==true||a.capabilities?.card_payments!=='active')return {ready:false,reason:'account_not_ready'};
  for(const p of prices){
   const found=await get('prices/'+p.providerPriceId);
   if(found.livemode!==true||found.object!=='price'||found.id!==p.providerPriceId||found.active!==true||found.currency!=='usd'||found.unit_amount!==p.amountMinor||found.type!=='recurring'||found.recurring?.interval!=='month'||found.recurring?.interval_count!==1||found.recurring?.usage_type!=='licensed'||found.billing_scheme!=='per_unit'||found.transform_quantity!=null||found.recurring?.trial_period_days!=null)return {ready:false,reason:'price_mismatch',plan:p.plan};
  }
  return {ready:true,reason:'catalog_verified'};
 }catch{return {ready:false,reason:'provider_read_failed'};}
}
