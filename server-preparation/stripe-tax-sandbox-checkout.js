// Isolated automatic-tax Checkout candidate, deliberately not imported by any
// deployed route. The proposal SQL must be installed in a disposable/staging
// database before this path can be reviewed for a real sandbox test.
// Never use this adapter with a live account, public customer or paid flow.
import {authorizeCheckout,checkoutPrice,newCheckoutPlans} from './checkout-gate.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {sandboxMarkerVerified} from './sandbox-access.js';
import {sandboxReturnUrl,verifiedHostedCheckoutUrl,isSandboxOrigin} from './stripe-return-url.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';

export const taxMode='stripe_automatic_exclusive';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export const stripeId=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const validPair=p=>p&&local(p.account)&&local(p.workspace);
const exclusiveProductCode='txcd_10103001'; // Owner-confirmed canonical business-use SaaS code.
export function controlledTaxPair(pairs,account,workspace){
 return Array.isArray(pairs)&&pairs.length>0&&pairs.length<=3&&pairs.every(validPair)&&
  new Set(pairs.map(p=>p.account+'|'+p.workspace)).size===pairs.length&&pairs.some(p=>p.account===account&&p.workspace===workspace);
}
export function checkedTaxSandboxPolicy(policy){
 if(!policy?.prices||Object.keys(policy.prices).length!==newCheckoutPlans.length)return null;
 const prices=newCheckoutPlans.map(plan=>checkoutPrice(policy,plan));
 return prices.every(p=>p&&isLaunchSubscriptionPrice(p.plan,p.amountMinor)&&stripeId(p.providerPriceId,'price_')&&!p.providerPriceId.includes('REPLACE'))&&
  new Set(prices.map(p=>p.providerPriceId)).size===prices.length?prices:null;
}

// For actual D1, batch executes both prepared writes in a single transaction.
// First write aborts on ID or unresolved-workspace collision. The second can
// insert only if the first inserted a fresh row. No mode may be attached to
// a previously created attempt. If the response is ambiguous, never POST.
export async function reserveTaxSandboxCheckout({db,origin,enabled,pairs,account,workspace,plan,policy,now,id=crypto.randomUUID()}){
 if(enabled!==true||!isSandboxOrigin(origin)||!controlledTaxPair(pairs,account,workspace)||!checkedTaxSandboxPolicy(policy)||!local(id)||!time(now)||typeof db?.batch!=='function'||!await sandboxMarkerVerified(db,origin))return null;
 let gate;
 try{gate=await authorizeCheckout(db,{account,workspace,plan,policy,now});}catch{return null;}
 if(!gate.allowed||gate.providerCustomerId!=null&&!stripeId(gate.providerCustomerId,'cus_'))return null;
 const p=gate.price;
 try{
  const writes=await db.batch([
   db.prepare(`INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at)
   SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin=? AND purpose='isolated_test_only')
   AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')
   AND NOT EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=? AND kind IN ('permanent','paid_cooldown') AND revoked_at IS NULL AND starts_at<=? AND (ends_at IS NULL OR ends_at>?))
   AND NOT EXISTS(SELECT 1 FROM billing_accounts WHERE workspace_id=? AND (provider_subscription_id IS NOT NULL OR status<>'free' OR plan_key<>'free' OR provider_customer_id IS NOT ?))
   RETURNING id,workspace_id,account_id,provider_price_id,amount_minor`).bind(id,workspace,account,plan,p.providerPriceId,p.amountMinor,now,now,origin,workspace,account,account,now,now,workspace,gate.providerCustomerId),
   db.prepare(`INSERT INTO checkout_tax_modes(attempt_id,environment,mode)
   SELECT id,'sandbox','stripe_automatic_exclusive' FROM checkout_attempts
   WHERE id=? AND changes()=1 RETURNING attempt_id,environment,mode`).bind(id)
  ]);
  if(!Array.isArray(writes)||writes.length!==2||
   !confirmedBillingWrite(writes[0],{id,workspace_id:workspace,account_id:account,provider_price_id:p.providerPriceId,amount_minor:p.amountMinor})||
   !confirmedBillingWrite(writes[1],{attempt_id:id,environment:'sandbox',mode:taxMode}))return null;
  return {attemptId:id,account,workspace,price:p,providerCustomerId:gate.providerCustomerId,idempotencyKey:'businesscheck/checkout/'+id};
 }catch{return null;}
}

// Fixed host, fixed sandbox credentials and a reviewed account ID. No response
// or provider account/customer identifier is exposed to browser logs.
export async function taxSandboxReader({secret,expectedAccountId,fetcher=fetch,simulationReads=false,checkoutLineItemsReads=false}){
 if(!/^sk_test_[A-Za-z0-9_]+$/.test(secret??'')||!stripeId(expectedAccountId,'acct_')||typeof fetcher!=='function')throw Error('Tax sandbox unavailable');
 const root='https://api.stripe.com/v1/';
 async function get(path){
  if(path!=='account'&&path!=='tax/settings'&&path!=='tax/registrations?status=active&limit=100'&&
   !/^(prices\/price_|products\/prod_|checkout\/sessions\/cs_test_|subscriptions\/sub_|invoices\/in_|payment_intents\/pi_|charges\/ch_|refunds\/re_)[A-Za-z0-9_]+$/.test(path)&&
   !/^invoice_payments\?invoice=in_[A-Za-z0-9_]+&limit=2&status=paid$/.test(path)&&
   !(checkoutLineItemsReads===true&&/^checkout\/sessions\/cs_test_[A-Za-z0-9_]+\/line_items\?limit=2$/.test(path))&&
   !(simulationReads===true&&/^(customers\/cus_|test_helpers\/test_clocks\/clock_)[A-Za-z0-9_]+$/.test(path)))throw Error('Invalid provider read');
  const response=await fetcher(root+path,{method:'GET',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2026-12-16.endive'},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Tax sandbox provider read failed');
  const obj=await response.json();
  // Refund objects omit livemode in Stripe's current API. Scope the
  // exception to an exact refund read under the verified test account;
  // refund reconciliation must separately verify its linked charge and intent.
  if(path.startsWith('refunds/')){
   if(obj?.object!=='refund'||obj.id!==path.slice('refunds/'.length)||
    (Object.hasOwn(obj,'livemode')&&obj.livemode!==false))throw Error('Tax sandbox refund mismatch');
  }else if(path!=='account'&&obj.object!=='list'&&obj.livemode!==false)throw Error('Tax sandbox mode mismatch');
  return obj;
 }
 const a=await get('account');
 if(a?.object!=='account'||a.id!==expectedAccountId||a.livemode===true)throw Error('Tax sandbox account mismatch');
 return get;
}

async function verifySandboxTaxCatalog(get,price){
 const [settings,registrations,providerPrice]=await Promise.all([get('tax/settings'),get('tax/registrations?status=active&limit=100'),get('prices/'+price.providerPriceId)]);
 // Candidate deliberately supports the sole reviewed KY registration and
 // declines zero-tax or other-state payments. This is not a legal tax rule.
 const reg=registrations?.data;
 if(settings?.livemode!==false||settings.status!=='active'||settings.head_office?.address?.country!=='US'||settings.head_office?.address?.state!=='KY'||
 registrations?.has_more!==false||!Array.isArray(reg)||reg.length!==1||reg[0]?.livemode!==false||reg[0]?.status!=='active'||reg[0]?.country!=='US'||reg[0].country_options?.us?.state!=='KY'||reg[0].country_options?.us?.type!=='state_sales_tax')return false;
 if(providerPrice?.object!=='price'||providerPrice.id!==price.providerPriceId||providerPrice.livemode!==false||providerPrice.active!==true||providerPrice.unit_amount!==price.amountMinor||providerPrice.currency!=='usd'||providerPrice.type!=='recurring'||providerPrice.tax_behavior!=='exclusive'||providerPrice.billing_scheme!=='per_unit'||providerPrice.transform_quantity!=null||providerPrice.recurring?.interval!=='month'||providerPrice.recurring?.interval_count!==1||providerPrice.recurring?.usage_type!=='licensed'||providerPrice.recurring?.trial_period_days!=null||!stripeId(providerPrice.product,'prod_'))return false;
 const product=await get('products/'+providerPrice.product);
 return product?.object==='product'&&product.id===providerPrice.product&&product.livemode===false&&product.active===true&&product.tax_code===exclusiveProductCode&&product.default_price===providerPrice.id;
}

async function recordCreation(db,id,state,sessionId,now){
 const write=await db.prepare(`UPDATE checkout_attempts SET state=?,provider_session_id=?,updated_at=?
 WHERE id=? AND state='creating' AND updated_at<=? AND EXISTS(SELECT 1 FROM checkout_tax_modes WHERE attempt_id=? AND environment='sandbox' AND mode='stripe_automatic_exclusive')
 RETURNING id,state,provider_session_id`).bind(state,sessionId,now,id,now,id).run();
 return confirmedBillingWrite(write,{id,state,provider_session_id:sessionId});
}

// With a sandbox marker and controlled account, this is the explicit boundary
// for a test Checkout POST. Do not expose as a public route until review.
export async function createTaxSandboxCheckout(args){
 const {db, origin, enabled, pairs, account, workspace, plan, policy, now, secret, expectedAccountId,fetcher=fetch,ambiguityTest=false}=args;
 if(enabled!==true||!isSandboxOrigin(origin)||!controlledTaxPair(pairs,account,workspace)||!checkedTaxSandboxPolicy(policy)||
  !/^sk_test_[A-Za-z0-9_]+$/.test(secret??'')||!stripeId(expectedAccountId,'acct_'))return {created:false,reason:'sandbox_unavailable'};
 // Defense in depth: only the separately sealed canonical staging pair comes
 // through the POST route; the actual reserve also independently checks marker.
 if(typeof ambiguityTest!=='boolean'||ambiguityTest&&(origin!=='https://businesscheck-staging.pages.dev'||pairs.length!==1||plan!=='business'))return {created:false,reason:'sandbox_unavailable'};
 const reserved=await reserveTaxSandboxCheckout(args);
 if(!reserved)return {created:false,reason:'reservation_unavailable'};
 let get;
 try{get=await taxSandboxReader({secret,expectedAccountId,fetcher});if(!await verifySandboxTaxCatalog(get,reserved.price))throw Error('Tax catalog mismatch');}
 catch{
  try{if(await recordCreation(db,reserved.attemptId,'failed',null,now))return {created:false,reason:'configuration_unavailable'};}catch{}
  return {created:false,reason:'reconciliation_required'};
 }
 const body=new URLSearchParams({mode:'subscription',success_url:sandboxReturnUrl(origin),cancel_url:sandboxReturnUrl(origin),
  'line_items[0][price]':reserved.price.providerPriceId,'line_items[0][quantity]':'1','automatic_tax[enabled]':'true',
  'adaptive_pricing[enabled]':'false',allow_promotion_codes:'false',billing_address_collection:'required',
  integration_identifier:'businesscheck_tax_sandbox_hqdzmrtv',client_reference_id:reserved.attemptId,
  'metadata[checkout_id]':reserved.attemptId,'metadata[workspace_id]':workspace,'metadata[purpose]':'subscription',
  'metadata[tax_mode]':taxMode,'subscription_data[metadata][checkout_id]':reserved.attemptId,
  'subscription_data[metadata][workspace_id]':workspace,'subscription_data[metadata][purpose]':'subscription',
  'subscription_data[metadata][tax_mode]':taxMode
 });
 if(reserved.providerCustomerId!=null){body.set('customer',reserved.providerCustomerId);body.set('customer_update[address]','auto');}
 try{
  const response=await fetcher('https://api.stripe.com/v1/checkout/sessions',{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':reserved.idempotencyKey},body:body.toString(),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Unknown sandbox checkout');
  const s=await response.json();
  if(s.object!=='checkout.session'||s.livemode!==false||!stripeId(s.id,'cs_test_')||s.status!=='open'||s.mode!=='subscription'||s.payment_status!=='unpaid'||s.automatic_tax?.enabled!==true||
   s.client_reference_id!==reserved.attemptId||s.metadata?.checkout_id!==reserved.attemptId||s.metadata?.workspace_id!==workspace||s.metadata?.purpose!=='subscription'||s.metadata?.tax_mode!==taxMode||
   s.amount_subtotal!==reserved.price.amountMinor||s.currency!=='usd'||(s.amount_total!=null&&(!positive(s.amount_total)||s.amount_total<s.amount_subtotal))||
   (reserved.providerCustomerId!=null&&s.customer!==reserved.providerCustomerId))throw Error('Unknown sandbox checkout');
  const url=verifiedHostedCheckoutUrl(s.url,s.id);
  // Deliberately discard only an already verified, unpaid TEST session response
  // before persisting its ID; the normal catch records the uncertainty. No URL
  // or provider identifier is emitted and no second request is made.
  if(ambiguityTest)throw Error('Sandbox checkout response unavailable');
  if(!await recordCreation(db,reserved.attemptId,'open',s.id,now))throw Error('Unconfirmed checkout record');
  return {created:true,sessionId:s.id,url};
 }catch{
  try{await recordCreation(db,reserved.attemptId,'uncertain',null,now);}catch{}
  return {created:false,reason:'reconciliation_required'};
 }
}
