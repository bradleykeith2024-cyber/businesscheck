import {PUBLIC_ORIGIN} from './public-registration.js';
import {verifiedLivePricePolicy} from './stripe-live-preflight.js';

const validAccount=v=>typeof v==='string'&&/^acct_[A-Za-z0-9]{1,64}$/.test(v);
const validProduct=v=>typeof v==='string'&&/^prod_[A-Za-z0-9_]{1,122}$/.test(v);
const validTaxCode=v=>typeof v==='string'&&/^txcd_[0-9]{8}$/.test(v)&&v!=='txcd_00000000';
const denied=reason=>({catalogVerified:false,checkoutReady:false,reason});

// Internal read-only pre-launch gate; intentionally not wired to a public API
// or a Checkout creator. An active collection registration is not proof of
// invoice taxability, location admission, reconciliation or refund readiness.
export async function inspectLiveTaxCatalog({env,request,fetcher=fetch,release=false}={}){
 try{
  if(new URL(request.url).origin!==PUBLIC_ORIGIN||env.LIVE_TAX_PREFLIGHT_ENABLED!=='true'||
     (release?(env.LIVE_CHECKOUT_ENABLED!=='true'||env.LIVE_KY_CHECKOUT_ENABLED!=='true'||env.LIVE_TAX_MODE!=='stripe_automatic_exclusive'||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'):(env.LIVE_CHECKOUT_ENABLED==='true'||env.PUBLIC_REGISTRATION_ENABLED==='true'))||typeof fetcher!=='function')return denied('prelaunch_access_unavailable');
  const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return denied('prelaunch_access_unavailable');
  const secret=env.STRIPE_LIVE_RESTRICTED_KEY,expected=env.STRIPE_LIVE_ACCOUNT_ID,
    prices=verifiedLivePricePolicy(env.LIVE_SUBSCRIPTION_POLICY),taxCode=env.LIVE_TAX_REVIEWED_PRODUCT_CODE;
  if(typeof secret!=='string'||!/^rk_live_[A-Za-z0-9_]{16,}$/.test(secret)||!validAccount(expected)||!prices||!validTaxCode(taxCode))return denied('configuration_unavailable');
  async function get(path){
   const response=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2026-12-16.endive'},signal:AbortSignal.timeout(10000)});
   if(!response?.ok)throw Error('Provider read failed');
   return response.json();
  }
  const account=await get('account');
  if(account?.object!=='account'||account.id!==expected||account.country!=='US'||account.charges_enabled!==true||
     account.payouts_enabled!==true||account.details_submitted!==true||account.capabilities?.card_payments!=='active'||
     account.requirements?.disabled_reason!==null||!Array.isArray(account.requirements?.currently_due)||account.requirements.currently_due.length!==0)return denied('account_not_ready');
  const settings=await get('tax/settings');
  if(settings?.object!=='tax.settings'||settings.livemode!==true||settings.status!=='active'||settings.head_office?.address?.country!=='US'||settings.head_office.address.state!=='KY')return denied('tax_settings_mismatch');
  const registrations=await get('tax/registrations?status=active&limit=100');
  if(registrations?.object!=='list'||registrations.has_more!==false||!Array.isArray(registrations.data)||registrations.data.length!==1)return denied('registration_review_required');
  const reg=registrations.data[0];
  if(reg?.object!=='tax.registration'||reg.livemode!==true||reg.status!=='active'||reg.country!=='US'||reg.country_options?.us?.state!=='KY'||reg.country_options.us.type!=='state_sales_tax')return denied('registration_review_required');
  const products=new Set();
  for(const expectedPrice of prices){
   const price=await get('prices/'+expectedPrice.providerPriceId);
   if(price?.object!=='price'||price.livemode!==true||price.id!==expectedPrice.providerPriceId||price.active!==true||
      price.currency!=='usd'||price.unit_amount!==expectedPrice.amountMinor||price.tax_behavior!=='exclusive'||price.type!=='recurring'||
      price.billing_scheme!=='per_unit'||price.transform_quantity!=null||price.recurring?.interval!=='month'||
      price.recurring.interval_count!==1||price.recurring.usage_type!=='licensed'||price.recurring.trial_period_days!=null||
      !validProduct(price.product)||products.has(price.product))return denied('price_mismatch');
   const product=await get('products/'+price.product);
   if(product?.object!=='product'||product.id!==price.product||product.livemode!==true||product.active!==true||
      product.tax_code!==taxCode||product.default_price!==price.id)return denied('product_mismatch');
   products.add(price.product);
  }
  return {catalogVerified:true,checkoutReady:false,reason:'live_tax_catalog_verified'};
 }catch{return denied('preflight_unavailable');}
}
