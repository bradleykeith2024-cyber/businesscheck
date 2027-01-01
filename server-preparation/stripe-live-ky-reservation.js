// Server-only Kentucky admission and gated Checkout draft; preparation
// defaults to closed-launch rehearsal. Never pass release=true from client data.
// The customer preparation POST creates no payment, invoice, or subscription.
// Checkout reservation/recheck only produce private evidence; no Checkout POST.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {inspectKyTaxAdmissionReview} from './ky-tax-admission-review.js';
import {prepareSavedTaxAddressCandidate} from './stripe-live-saved-tax-address.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {inspectLiveTaxCatalog} from './stripe-live-tax-preflight.js';
import {verifiedLivePricePolicy} from './stripe-live-preflight.js';
import {authorizeCheckout} from './checkout-gate.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {liveCheckoutContext} from './live-checkout-context.js';
import {verifiedLiveCheckoutUrl} from './stripe-live-checkout.js';
import {KY_MONITOR_ADMISSION_CAPACITY_SQL,kyMonitorNewAdmissionCapacity} from './ky-monitor-admission-capacity.js';

const mode='stripe_automatic_exclusive',scope='kentucky_only';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const provider=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const wallClock=()=>Math.floor(Date.now()/1000);
const currentTime=(clock,started)=>{const t=clock();if(!time(t)||!time(started)||t<started||t-started>60)throw Error('Stale preparation');return t;};
const denied=(reason='preparation_unavailable')=>({candidateReady:false,paymentAllowed:false,reason});
const field=s=>typeof s==='string'&&s.length>0&&s.length<=200&&s===s.trim()&&!/[\x00-\x1f\x7f]/.test(s);
// Keep raw address ephemeral and send it only to the exact provider.
function address(a){
 if(!a||Object.keys(a).some(k=>!['country','state','postal_code','city','line1','line2'].includes(k))||
  a.country!=='US'||a.state!=='KY'||!/^\d{5}(-\d{4})?$/.test(a.postal_code)||!field(a.city)||!field(a.line1)||
  (a.line2!=null&&a.line2!==''&&!field(a.line2)))return null;
 return {country:'US',state:'KY',postal_code:a.postal_code,city:a.city,line1:a.line1,line2:a.line2??''};
}
function sameAddress(a,b){
 const x=address(a),y=address(b);
 return !!x&&!!y&&Object.keys(x).every(k=>x[k]===y[k]);
}
async function context({env,request,now,fetcher,release=false}){
 if(!time(now)||request?.method!=='POST'||new URL(request.url).origin!==PUBLIC_ORIGIN||request.headers.get('Origin')!==PUBLIC_ORIGIN||
  env.LIVE_TAX_KY_PREPARATION_ENABLED!=='true'||(release?env.LIVE_CHECKOUT_ENABLED!=='true':(env.LIVE_CHECKOUT_ENABLED!=='false'||env.PUBLIC_REGISTRATION_ENABLED!=='false'))||
  env.CUSTOMER_AUTH_ENABLED!=='true'||env.LIVE_TAX_MODE!==mode||env.LIVE_TAX_ADMISSION_SCOPE!==scope||
  !/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')||!provider(env.STRIPE_LIVE_ACCOUNT_ID,'acct_')||
  !inspectKyTaxAdmissionReview(env.LIVE_KY_TAX_REVIEW,now).reviewComplete)return null;
 const db=env.DB;if(!db||typeof fetcher!=='function')return null;
 if(release&&!await liveCheckoutContext(env,request,{taxMode:mode,now}))return null;
 const marker=await db.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
 if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0||await taxSandboxSchema(db)!=='installed')return null;
 const schema=await db.prepare(`SELECT (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('live_ky_customer_provisions','live_ky_checkout_admissions')) AS tables,
 (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('live_ky_customer_provision_guard','live_ky_customer_provision_transition','live_ky_customer_provision_no_delete','live_ky_checkout_admission_guard','live_ky_checkout_admission_immutable','live_ky_checkout_admission_no_delete','live_ky_tax_payment_requires_admission')) AS triggers`).first();
 if(schema?.tables!==2||schema.triggers!==7)return null;
 const account=await authenticatedAccount(db,request,now),session=await sessionHash(readSessionToken(request));
 if(!account||!session)return null;
 const prices=verifiedLivePricePolicy(env.LIVE_SUBSCRIPTION_POLICY);if(!prices)return null;
 const policy={enabled:true,currency:'USD',interval:'month',prices:Object.fromEntries(prices.map(p=>[p.plan,p]))};
 const catalog=await inspectLiveTaxCatalog({env,request,fetcher,release});if(!catalog.catalogVerified)return null;
 return {db,account,session,policy};
}
async function providerCall(env,fetcher,path,body=null,id=null){
 if(path!=='customers'&&!/^customers\/cus_[A-Za-z0-9_]+\?expand%5B%5D=tax$/.test(path))throw Error('Unexpected provider path');
 const r=await fetcher('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',redirect:'manual',headers:{
  Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive',
  ...(body?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'businesscheck/ky-customer/'+id}:{})},
  ...(body?{body:body.toString()}:{}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Provider verification required');
 return r.json();
}
function matchesCustomer(c,provision,workspace,id){
 return c?.object==='customer'&&c.livemode===true&&c.deleted!==true&&provider(c.id,'cus_')&&
  (id==null||c.id===id)&&c.metadata?.businesscheck_workspace===workspace&&c.metadata?.businesscheck_provision===provision&&
  c.shipping===null&&c.tax_exempt==='none'&&c.tax?.provider==='stripe'&&c.tax.automatic_tax==='supported'&&
  c.tax.location?.country==='US'&&c.tax.location.state==='KY'&&c.tax.location.source==='billing_address'&&!!address(c.address);
}
async function ownerGate(c,workspace,plan,now){
 if(!local(workspace))return null;
 const a=await authorizeCheckout(c.db,{account:c.account,workspace,plan,policy:c.policy,now});
 if(!a.allowed||a.providerCustomerId!=null)return null;
 const seat=plan==='business'?5:plan==='business_plus'?20:0;
 const m=await c.db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE workspace_id=?').bind(workspace).first();
 const i=await c.db.prepare('SELECT COUNT(*) AS n FROM team_invitations WHERE workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?').bind(workspace,now).first();
 if(!Number.isSafeInteger(m?.n)||m.n<1||!Number.isSafeInteger(i?.n)||i.n<0||m.n+i.n>seat)return null;
 return a;
}
async function recordProvision(db,{workspace,id,state,customer,now,session,account}){
 const r=await db.prepare(`UPDATE live_ky_customer_provisions SET state=?,customer_id=?,updated_at=? WHERE workspace_id=? AND provision_id=? AND state='creating'
 AND (?='uncertain' OR EXISTS(SELECT 1 FROM account_sessions WHERE token_hash=? AND account_id=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?))
 RETURNING workspace_id,provision_id,state,customer_id`).bind(state,customer,now,workspace,id,state,session,account,now,now).run();
 return confirmedBillingWrite(r,{workspace_id:workspace,provision_id:id,state,customer_id:customer});
}
export async function prepareLiveKyCustomer({env,request,workspace,plan,billingAddress,confirmation,clock=wallClock,now=clock(),fetcher=fetch,id=crypto.randomUUID(),release=false}={}){
 const a=address(billingAddress);
 if(!a||!local(id)||confirmation!=='VERIFY KENTUCKY BILLING ADDRESS')return denied();
 try{
  const started=now;currentTime(clock,started);const c=await context({env,request,now,fetcher,release});now=currentTime(clock,started);if(!c||!await ownerGate(c,workspace,plan,now))return denied();
  if(release){
   const existing=await c.db.prepare('SELECT state FROM live_ky_customer_provisions WHERE workspace_id=?').bind(workspace).first();
   if(existing){
    const cp=await readReadyCustomer(c,env,workspace,fetcher);now=currentTime(clock,started);
    if(!cp||!sameAddress(cp.stripe.address,a)||await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))return denied();
    return {candidateReady:true,paymentAllowed:false,reason:'customer_provision_verified'};
   }
  }
  const r=await c.db.prepare(`INSERT INTO live_ky_customer_provisions(workspace_id,account_id,provision_id,provider_account_id,state,created_at,updated_at)
   SELECT ?,?,?,?,'creating',?,? WHERE EXISTS(SELECT 1 FROM account_sessions WHERE token_hash=? AND account_id=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?)
   RETURNING workspace_id,account_id,provision_id,state`).bind(workspace,c.account,id,env.STRIPE_LIVE_ACCOUNT_ID,now,now,c.session,c.account,now,now).run();
  if(!confirmedBillingWrite(r,{workspace_id:workspace,account_id:c.account,provision_id:id,state:'creating'}))return denied('provision_reconciliation_required');
  // Recheck the authenticated owner and permission after catalog reads and
  // durable reservation. A lost result never triggers another provider POST.
  now=currentTime(clock,started);if(await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))return denied('provision_reconciliation_required');
  const body=new URLSearchParams({'tax[validate_location]':'immediately',tax_exempt:'none','expand[0]':'tax',
   'metadata[businesscheck_workspace]':workspace,'metadata[businesscheck_provision]':id});
  for(const [k,v] of Object.entries(a))if(v!=='')body.set('address['+k+']',v);
  try{
   const stripe=await providerCall(env,fetcher,'customers',body,id);now=currentTime(clock,started);
   if(!matchesCustomer(stripe,id,workspace,null)||!sameAddress(stripe.address,a)||
    stripe.default_source!==null||stripe.invoice_settings?.default_payment_method!==null)throw Error('Customer verification required');
   if(await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))throw Error('Access changed');
   if(!await recordProvision(c.db,{workspace,id,state:'ready',customer:stripe.id,now,session:c.session,account:c.account}))throw Error('Unknown write result');
   return {candidateReady:true,paymentAllowed:false,reason:'customer_provision_verified'};
  }catch{
   try{await recordProvision(c.db,{workspace,id,state:'uncertain',customer:null,now,session:c.session,account:c.account});}catch{}
   return denied('provision_reconciliation_required');
  }
 }catch{return denied();}
}
async function readReadyCustomer(c,env,workspace,fetcher){
 const p=await c.db.prepare('SELECT * FROM live_ky_customer_provisions WHERE workspace_id=? AND account_id=? AND state=\'ready\'').bind(workspace,c.account).first();
 if(!p||p.provider_account_id!==env.STRIPE_LIVE_ACCOUNT_ID||!provider(p.customer_id,'cus_')||!local(p.provision_id))return null;
 const stripe=await providerCall(env,fetcher,'customers/'+p.customer_id+'?expand%5B%5D=tax');
 return matchesCustomer(stripe,p.provision_id,workspace,p.customer_id)?{p,stripe}:null;
}
async function verifyCandidate({c,env,workspace,id,now,clock,started,fetcher,privateDigestKey,priorEvidence=null}){
 const cp=await readReadyCustomer(c,env,workspace,fetcher);now=currentTime(clock,started);if(!cp)return null;
 const a=await prepareSavedTaxAddressCandidate({rawPolicy:env.LIVE_KY_TAX_REVIEW,admissionScope:scope,now,customerObservedAt:now,
  liveAccountId:env.STRIPE_LIVE_ACCOUNT_ID,observedAccountId:cp.p.provider_account_id,verifiedProductTaxCode:env.LIVE_TAX_REVIEWED_PRODUCT_CODE,
  binding:{workspaceId:workspace,accountId:c.account,attemptId:id,customerId:cp.p.customer_id},customer:cp.stripe,privateDigestKey,priorEvidence});
 return a.candidateReady&&a.paymentAllowed===false?{...a,observedAt:now}:null;
}
// Atomic, server-owned checkout reservation and matching private location
// receipt. No session creation, URL, or authorization to charge is returned.
export async function reserveLiveKyTaxCheckout({env,request,workspace,plan,clock=wallClock,now=clock(),privateDigestKey,fetcher=fetch,id=crypto.randomUUID(),release=false}={}){
 if(!local(id))return denied();
 try{
  const started=now;currentTime(clock,started);const c=await context({env,request,now,fetcher,release});now=currentTime(clock,started);if(!c)return denied();
  const gate=await ownerGate(c,workspace,plan,now);if(!gate)return denied();
  const a=await verifyCandidate({c,env,workspace,id,now,clock,started,fetcher,privateDigestKey});if(!a)return denied();
  const e=a.evidence,p=gate.price;now=currentTime(clock,started);if(e.expiresAt<=now)return denied();
  if(await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))return denied();
  const results=await c.db.batch([
   c.db.prepare(`INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM account_sessions WHERE token_hash=? AND account_id=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?)
    ${release?' AND '+KY_MONITOR_ADMISSION_CAPACITY_SQL:''}
    RETURNING id,workspace_id,account_id,amount_minor`).bind(id,workspace,c.account,plan,p.providerPriceId,p.amountMinor,now,now,c.session,c.account,now,now),
   c.db.prepare(`INSERT INTO checkout_tax_modes(attempt_id,environment,mode) SELECT id,'live',? FROM checkout_attempts WHERE id=? AND changes()=1 RETURNING attempt_id,environment,mode`).bind(mode,id),
   c.db.prepare(`INSERT INTO live_ky_checkout_admissions(attempt_id,workspace_id,account_id,customer_id,provider_account_id,policy_version,address_digest,region,observed_at,expires_at)
    SELECT ?,?,?,?,?,?,?, 'KY',?,? WHERE changes()=1 RETURNING attempt_id,workspace_id,customer_id,region`).bind(id,workspace,c.account,e.customerId,env.STRIPE_LIVE_ACCOUNT_ID,e.policyVersion,e.addressDigest,a.observedAt,e.expiresAt)
  ]);
  if(!Array.isArray(results)||results.length!==3||!confirmedBillingWrite(results[0],{id,workspace_id:workspace,account_id:c.account,amount_minor:p.amountMinor})||
   !confirmedBillingWrite(results[1],{attempt_id:id,environment:'live',mode})||!confirmedBillingWrite(results[2],{attempt_id:id,workspace_id:workspace,customer_id:e.customerId,region:'KY'}))return denied('reservation_reconciliation_required');
  return {candidateReady:true,paymentAllowed:false,reason:'reserved_for_provider_enforcement_rehearsal',attemptId:id};
 }catch{return denied('reservation_reconciliation_required');}
}
// Read-only pre-POST rehearsal, re-authenticating the owner and re-reading
// exact saved provider address. Receipt cannot be extended or replaced.
export async function recheckLiveKyTaxCheckout({env,request,workspace,attemptId,clock=wallClock,now=clock(),privateDigestKey,fetcher=fetch,release=false}={}){
 if(!local(attemptId)||!local(workspace))return denied();
 try{
  const started=now;currentTime(clock,started);const c=await context({env,request,now,fetcher,release});now=currentTime(clock,started);if(!c)return denied();
  const r=await c.db.prepare(`SELECT a.plan_key,a.provider_price_id,a.amount_minor,k.* FROM checkout_attempts a
   JOIN checkout_tax_modes m ON m.attempt_id=a.id JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id
   WHERE a.id=? AND a.workspace_id=? AND a.account_id=? AND a.state='creating' AND a.provider_session_id IS NULL
   AND m.environment='live' AND m.mode=? AND k.expires_at>?`).bind(attemptId,workspace,c.account,mode,now).first();
  if(!r||r.provider_account_id!==env.STRIPE_LIVE_ACCOUNT_ID)return denied();
  const gate=await ownerGate(c,workspace,r.plan_key,now);if(!gate||gate.price.providerPriceId!==r.provider_price_id||gate.price.amountMinor!==r.amount_minor)return denied();
  const prior={accountId:c.account,workspaceId:workspace,attemptId,customerId:r.customer_id,policyVersion:r.policy_version,country:'US',region:'KY',admissionScope:scope,addressDigest:r.address_digest,expiresAt:r.expires_at};
  const a=await verifyCandidate({c,env,workspace,id:attemptId,now,clock,started,fetcher,privateDigestKey,priorEvidence:prior});
  now=currentTime(clock,started);if(!a||a.evidence.expiresAt<=now||await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,r.plan_key,now))return denied();
  const current=await c.db.prepare('SELECT state,provider_session_id FROM checkout_attempts WHERE id=? AND workspace_id=? AND account_id=?').bind(attemptId,workspace,c.account).first();
  if(current?.state!=='creating'||current.provider_session_id!==null)return denied();
  return {candidateReady:true,paymentAllowed:false,reason:'verified_for_provider_enforcement_rehearsal'};
 }catch{return denied();}
}

// The only draft live taxable Checkout POST boundary. A successful Stripe
// response is not a paid subscription. All independent release readiness
// flags, authenticated owner and exact durable admission must pass. The
// endpoint is not deployed/activated by this code change.
export async function createLiveKyTaxCheckout({env,request,workspace,plan,billingAddress,confirmation,clock=wallClock,fetcher=fetch,provisionId=crypto.randomUUID(),attemptId=crypto.randomUUID()}={}){
 let c=null,started,now,posted=false,reserved=false;
 const fail=async(state)=>{
  if(!reserved||!c)return {created:false,reason:'checkout_unavailable'};
  try{
   const write=await c.db.prepare(`UPDATE checkout_attempts SET state=?,updated_at=? WHERE id=? AND workspace_id=? AND account_id=? AND state='creating' AND provider_session_id IS NULL
    AND EXISTS(SELECT 1 FROM checkout_tax_modes WHERE attempt_id=? AND environment='live' AND mode=?) RETURNING id,state`)
    .bind(state,Math.max(clock(),now),attemptId,workspace,c.account,attemptId,mode).run();
   if(confirmedBillingWrite(write,{id:attemptId,state})&&state==='failed')return {created:false,reason:'checkout_unavailable'};
  }catch{}
  return {created:false,reason:'reconciliation_required'};
 };
 try{
  const rawKey=env.LIVE_KY_ADDRESS_DIGEST_KEY;
  if(confirmation!=='START PAID SUBSCRIPTION'||!address(billingAddress)||!local(workspace)||!local(provisionId)||!local(attemptId)||typeof rawKey!=='string'||!/^[a-f0-9]{64}$/.test(rawKey))return {created:false,reason:'checkout_unavailable'};
  const key=Uint8Array.from(rawKey.match(/../g),x=>parseInt(x,16));
  started=clock();now=started;
  c=await context({env,request,now,fetcher,release:true});now=currentTime(clock,started);
  if(!c||!await ownerGate(c,workspace,plan,now)||!await kyMonitorNewAdmissionCapacity(c.db))return {created:false,reason:'checkout_unavailable'};
  const provision=await prepareLiveKyCustomer({env,request,workspace,plan,billingAddress,confirmation:'VERIFY KENTUCKY BILLING ADDRESS',clock,fetcher,id:provisionId,release:true});
  now=currentTime(clock,started);
  if(!provision.candidateReady)return {created:false,reason:provision.reason};
  const reservation=await reserveLiveKyTaxCheckout({env,request,workspace,plan,clock,privateDigestKey:key,fetcher,id:attemptId,release:true});
  if(!reservation.candidateReady)return {created:false,reason:reservation.reason};
  reserved=true;
  const recheck=await recheckLiveKyTaxCheckout({env,request,workspace,attemptId,clock,privateDigestKey:key,fetcher,release:true});
  now=currentTime(clock,started);
  if(!recheck.candidateReady)return fail('failed');
  const row=await c.db.prepare(`SELECT a.plan_key,a.provider_price_id,a.amount_minor,k.* FROM checkout_attempts a JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id
   JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE a.id=? AND a.account_id=? AND a.workspace_id=? AND a.state='creating' AND a.provider_session_id IS NULL AND m.environment='live' AND m.mode=?`).bind(attemptId,c.account,workspace,mode).first();
  const gate=await ownerGate(c,workspace,plan,now);
  if(!row||row.plan_key!==plan||row.provider_account_id!==env.STRIPE_LIVE_ACCOUNT_ID||row.expires_at<=now||!provider(row.customer_id,'cus_')||
   !gate||gate.price.providerPriceId!==row.provider_price_id||gate.price.amountMinor!==row.amount_minor||await authenticatedAccount(c.db,request,now)!==c.account)return fail('failed');
  const expires=now+35*60,returnUrl=PUBLIC_ORIGIN+'/account.html';
  const body=new URLSearchParams({mode:'subscription',customer:row.customer_id,success_url:returnUrl,cancel_url:returnUrl,
   'line_items[0][price]':row.provider_price_id,'line_items[0][quantity]':'1','automatic_tax[enabled]':'true','adaptive_pricing[enabled]':'false',
   'allowed_payment_method_types[0]':'card',payment_method_collection:'always',allow_promotion_codes:'false',billing_address_collection:'auto',
   'customer_update[address]':'never','customer_update[name]':'never','customer_update[shipping]':'never',expires_at:String(expires),
   client_reference_id:attemptId,'metadata[checkout_id]':attemptId,'metadata[workspace_id]':workspace,'metadata[purpose]':'subscription','metadata[tax_mode]':mode,
   'subscription_data[metadata][checkout_id]':attemptId,'subscription_data[metadata][workspace_id]':workspace,
   'subscription_data[metadata][purpose]':'subscription','subscription_data[metadata][tax_mode]':mode});
  // A final exact provider customer read before writing; tax location cannot
  // be inferred merely from address fields or an unverified tax total.
  const prior={accountId:c.account,workspaceId:workspace,attemptId,customerId:row.customer_id,policyVersion:row.policy_version,country:'US',region:'KY',admissionScope:scope,addressDigest:row.address_digest,expiresAt:row.expires_at};
  const before=await verifyCandidate({c,env,workspace,id:attemptId,now,clock,started,fetcher,privateDigestKey:key,priorEvidence:prior});
  now=currentTime(clock,started);
  if(!before||row.expires_at<=now||await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))return fail('failed');
  posted=true;
  const response=await fetcher('https://api.stripe.com/v1/checkout/sessions',{method:'POST',redirect:'manual',
   headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded',
    'Idempotency-Key':'businesscheck/ky-checkout/'+attemptId},body:body.toString(),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Ambiguous Checkout response');
  const s=await response.json();now=currentTime(clock,started);
  const tax=s?.total_details?.amount_tax,base=row.amount_minor;
  if(!provider(s?.id,'cs_live_')||s.object!=='checkout.session'||s.livemode!==true||s.mode!=='subscription'||s.status!=='open'||s.payment_status!=='unpaid'||
   s.customer!==row.customer_id||s.client_reference_id!==attemptId||s.metadata?.checkout_id!==attemptId||s.metadata?.workspace_id!==workspace||
   s.metadata?.purpose!=='subscription'||s.metadata?.tax_mode!==mode||s.automatic_tax?.enabled!==true||s.automatic_tax?.provider!=='stripe'||s.automatic_tax.status!=='complete'||
   s.automatic_tax.liability?.type!=='self'||s.adaptive_pricing?.enabled!==false||s.billing_address_collection!=='auto'||s.shipping_address_collection!==null||
   s.allow_promotion_codes!==false||s.payment_method_collection!=='always'||!Array.isArray(s.payment_method_types)||s.payment_method_types.length!==1||s.payment_method_types[0]!=='card'||!Array.isArray(s.allowed_payment_method_types)||s.allowed_payment_method_types.length!==1||s.allowed_payment_method_types[0]!=='card'||
   s.subscription!==null||s.invoice!==null||s.payment_intent!==null||s.currency!=='usd'||s.amount_subtotal!==base||!Number.isSafeInteger(tax)||tax<=0||
   s.amount_total!==base+tax||s.total_details.amount_discount!==0||s.total_details.amount_shipping!==0||s.expires_at!==expires||
   s.success_url!==returnUrl||s.cancel_url!==returnUrl)throw Error('Unexpected Checkout evidence');
  const url=verifiedLiveCheckoutUrl(s.url,s.id);
  const after=await verifyCandidate({c,env,workspace,id:attemptId,now,clock,started,fetcher,privateDigestKey:key,priorEvidence:prior});
  now=currentTime(clock,started);
  if(!after||row.expires_at<=now||await authenticatedAccount(c.db,request,now)!==c.account||!await ownerGate(c,workspace,plan,now))throw Error('Checkout access changed');
  const write=await c.db.prepare(`UPDATE checkout_attempts SET state='open',provider_session_id=?,updated_at=? WHERE id=? AND account_id=? AND workspace_id=? AND state='creating' AND provider_session_id IS NULL
   AND EXISTS(SELECT 1 FROM account_sessions WHERE token_hash=? AND account_id=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?)
   AND EXISTS(SELECT 1 FROM live_ky_checkout_admissions WHERE attempt_id=? AND customer_id=? AND address_digest=? AND expires_at>?)
   RETURNING id,state,provider_session_id`).bind(s.id,now,attemptId,c.account,workspace,c.session,c.account,now,now,attemptId,row.customer_id,row.address_digest,now).run();
  if(!confirmedBillingWrite(write,{id:attemptId,state:'open',provider_session_id:s.id}))throw Error('Checkout outcome uncertain');
  return {created:true,url};
 }catch{return fail(posted?'uncertain':'failed');}
}
