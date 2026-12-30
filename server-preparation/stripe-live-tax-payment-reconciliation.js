// Draft internal adapter for live-mode paid events. The draft-only route
// is gated; the separately enabled initial-payment hold can update only the
// exact verified Stripe subscription to prevent automatic renewal collection.
// A future checkout must establish location eligibility *before* payment.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {verifiedLivePricePolicy} from './stripe-live-preflight.js';
import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {verifyLiveStripeTaxedInvoicePayment} from './stripe-initial-payment.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {matchesKyAdmissionAddress} from './stripe-live-saved-tax-address.js';
import {ensureLiveKyRenewalHold,indefiniteKyRenewalHold} from './stripe-live-ky-renewal-hold.js';

const taxMode='stripe_automatic_exclusive';
const valid=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const obj=(x,id,type)=>x?.object===type&&x.id===id&&x.livemode===true;
const initialTypes=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded']);
const stop=reason=>({applied:false,reason});
const matchesMetadata=(s,a)=>s?.metadata?.checkout_id===a.id&&s.metadata.workspace_id===a.workspace_id&&s.metadata.purpose==='subscription'&&s.metadata.tax_mode===taxMode;

// Deliberately narrow, explicitly configured proof policy reflecting the
// reviewed active registration, not a conclusion on nationwide taxability.
// A changed registration or zero-tax reason requires a reviewed policy update.
function approvedCollection(raw){
 try{
  const r=JSON.parse(raw);
  if(r&&Object.keys(r).length===3&&r.country==='US'&&Array.isArray(r.regions)&&r.regions.length===1&&r.regions[0]==='KY'&&Array.isArray(r.zeroTaxRules)&&r.zeroTaxRules.length===0)return [{country:'US',region:'KY'}];
 }catch{}
 return null;
}
function validAttempt(a){
 return a?.environment==='live'&&a.mode===taxMode&&local(a.id)&&local(a.workspace_id)&&local(a.account_id)&&
  valid(a.provider_session_id,'cs_live_')&&valid(a.provider_price_id,'price_')&&isLaunchSubscriptionPrice(a.plan_key,a.amount_minor);
}

async function gatedConfig(env,request){
 if(new URL(request.url).origin!==PUBLIC_ORIGIN||request.method!=='POST'||env.LIVE_WEBHOOK_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_MODE!==taxMode||
  !/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')||!valid(env.STRIPE_LIVE_ACCOUNT_ID,'acct_')||!env.DB)return null;
 const collection=approvedCollection(env.LIVE_TAX_COLLECTION_POLICY);
 if(!collection)return null;
 const db=env.DB,marker=await db.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
 if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0||await taxSandboxSchema(db)!=='installed')return null;
 return {db,collection,secret:env.STRIPE_LIVE_RESTRICTED_KEY,expectedAccount:env.STRIPE_LIVE_ACCOUNT_ID};
}

async function liveTaxReader({secret,expectedAccount,fetcher}){
 async function get(path){
  if(path!=='account'&&!/^(checkout\/sessions\/cs_live_|subscriptions\/sub_|invoices\/in_|payment_intents\/pi_|charges\/ch_)[A-Za-z0-9_]+$/.test(path)&&!/^invoice_payments\?invoice=in_[A-Za-z0-9_]+&limit=2&status=paid$/.test(path))throw Error('Unexpected live tax read');
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'manual',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2026-12-16.endive'},signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Provider read failed');
  const v=await r.json();
  if(path==='account'){
   if(v?.object!=='account'||v.id!==expectedAccount||v.livemode===false)throw Error('Unexpected provider account');
  }else if(path.startsWith('invoice_payments?')){
   if(v?.object!=='list'||v.has_more!==false||!Array.isArray(v.data)||v.data.length!==1||v.data[0]?.livemode!==true)throw Error('Unexpected invoice payment list');
  }else if(v?.livemode!==true||v.id!==path.split('/').at(-1))throw Error('Unexpected provider object');
  return v;
 }
 await get('account');
 return get;
}

// Only acknowledge an existing live payment after matching its immutable
// tax row, exact event object boundary, billing event and gross ledger.
// Do not consult the current subscription or attempt to apply a replay again.
async function eventReplay(db,event){
 const prior=await db.prepare(`SELECT t.*,a.provider_session_id,a.workspace_id,m.environment,m.mode,p.gross_minor AS ledger_gross,
 p.currency AS ledger_currency,p.status AS payment_status,p.purpose,p.workspace_id AS ledger_workspace,e.event_type
 FROM subscription_tax_payments t JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN checkout_tax_modes m ON m.attempt_id=a.id JOIN payment_ledger p ON p.provider_payment_id=t.payment_id
 JOIN billing_events e ON e.provider_event_id=t.event_id WHERE t.event_id=?`).bind(event.id).first();
 const existing=await db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
 if(!prior)return existing?'conflict':null;
 const initial=initialTypes.has(event.type),good=prior.environment==='live'&&prior.mode===taxMode&&prior.currency==='USD'&&prior.ledger_currency==='USD'&&prior.ledger_gross===prior.gross_minor&&
  prior.ledger_workspace===prior.workspace_id&&prior.payment_status==='succeeded'&&prior.purpose==='subscription'&&
  (initial?prior.kind==='initial'&&prior.event_type==='initial_subscription_paid'&&prior.provider_session_id===event.data.object.id:
   prior.kind==='renewal'&&prior.event_type==='subscription_renewal_paid'&&prior.invoice_id===event.data.object.id);
 return good?'already_applied':'conflict';
}
async function applySnapshot({db,a,event,verified,customerId,subscriptionId,initial,previousEnd,now}){
 const t=verified?.taxEvidence;
 if(!t||t.taxMode!==taxMode||t.country!=='US'||t.region!=='KY'||t.taxMinor<=0||t.baseMinor!==a.amount_minor||verified.priceId!==a.provider_price_id||
  t.grossMinor!==verified.amountPaidMinor||!time(verified.paidAt)||verified.paidAt>now||!time(verified.periodStart)||!time(verified.periodEnd)||verified.periodEnd<=now||
  verified.periodEnd-verified.periodStart<28*86400||verified.periodEnd-verified.periodStart>32*86400)return stop('reconciliation_required');
 if(initial&&(verified.paidAt<a.created_at||verified.periodEnd>verified.paidAt+32*86400))return stop('reconciliation_required');
 const kind=initial?'initial':'renewal';
 const prior=await db.prepare('SELECT * FROM subscription_tax_payments WHERE payment_id=? OR invoice_id=?').bind(verified.paymentId,t.invoiceId).first();
 if(prior){
  const match=prior.payment_id===verified.paymentId&&prior.invoice_id===t.invoiceId&&prior.attempt_id===a.id&&prior.customer_id===customerId&&prior.subscription_id===subscriptionId&&prior.kind===kind&&
   prior.base_minor===t.baseMinor&&prior.tax_minor===t.taxMinor&&prior.gross_minor===t.grossMinor&&prior.period_end===verified.periodEnd&&(initial||prior.previous_end===verified.periodStart);
  if(!match)return stop('reconciliation_required');
  // New signed event ID, same payment: require the original immutable write
  // and ledger, never insert another payment or extend again.
  const oldEvent={...event,id:prior.event_id};
  return stop(await eventReplay(db,oldEvent)==='already_applied'?'already_applied':'reconciliation_required');
 }
 if(initial&&a.state!=='open'||!initial&&(verified.periodStart!==previousEnd||verified.paidAt<previousEnd-7*86400||verified.periodEnd-previousEnd<28*86400||verified.periodEnd-previousEnd>32*86400))return stop('reconciliation_required');
 // Single INSERT and existing activation/renewal triggers are atomic. If the
 // response is lost, exact readback confirms or leaves it retryable; no repeat
 // write in the same invocation and no monetary provider action.
 try{
  const write=await db.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING payment_id,event_id,invoice_id,attempt_id`)
   .bind(verified.paymentId,event.id,t.invoiceId,a.id,customerId,subscriptionId,kind,t.baseMinor,t.taxMinor,t.grossMinor,t.currency,t.country,t.region,JSON.stringify(t.taxabilityReasons),previousEnd,verified.periodEnd,verified.paidAt,now).run();
  if(confirmedBillingWrite(write,{payment_id:verified.paymentId,event_id:event.id,invoice_id:t.invoiceId,attempt_id:a.id})&&await eventReplay(db,event)==='already_applied')return {applied:true};
 }catch{}
 return stop(await eventReplay(db,event)==='already_applied'?'already_applied':'reconciliation_required');
}

// Require the exact provision and admission receipt for new KY payments.
// A frozen invoice address is checked even on renewals; the initial session
// must independently match it. This is settlement verification, NOT a
// pre-payment renewal guard or authorization to collect.
export async function verifyKyPaidAddress({db,attempt,invoice,session=null,providerAccount,privateDigestKey}={}){
 try{
  if(!attempt||!local(attempt.id)||!local(attempt.workspace_id)||!local(attempt.account_id)||!valid(providerAccount,'acct_')||
    invoice?.object!=='invoice'||invoice.livemode!==true||!valid(invoice.customer,'cus_')||
    invoice.customer_tax_exempt!=='none'||invoice.customer_shipping!=null)return false;
  const r=await db.prepare(`SELECT r.* FROM live_ky_checkout_admissions r
   JOIN live_ky_customer_provisions p ON p.workspace_id=r.workspace_id
   WHERE r.attempt_id=? AND r.workspace_id=? AND r.account_id=? AND r.customer_id=? AND r.provider_account_id=?
   AND p.state='ready' AND p.account_id=r.account_id AND p.customer_id=r.customer_id AND p.provider_account_id=r.provider_account_id`)
   .bind(attempt.id,attempt.workspace_id,attempt.account_id,invoice.customer,providerAccount).first();
  if(!r||r.attempt_id!==attempt.id||r.workspace_id!==attempt.workspace_id||r.account_id!==attempt.account_id||
   r.customer_id!==invoice.customer||r.provider_account_id!==providerAccount)return false;
  if(!await matchesKyAdmissionAddress({receipt:r,address:invoice.customer_address,privateDigestKey}))return false;
  if(session!==null&&(!obj(session,attempt.provider_session_id,'checkout.session')||session.customer!==invoice.customer||session.invoice!==invoice.id||
   session.customer_details?.tax_exempt!=='none'||!await matchesKyAdmissionAddress({receipt:r,address:session.customer_details?.address,privateDigestKey})))return false;
  return true;
 }catch{return false;}
}
function kyDigestKey(env){
 const raw=env.LIVE_KY_ADDRESS_DIGEST_KEY;
 return env.LIVE_TAX_ADMISSION_SCOPE==='kentucky_only'&&typeof raw==='string'&&/^[a-f0-9]{64}$/.test(raw)
  ?Uint8Array.from(raw.match(/../g),x=>parseInt(x,16)):null;
}
async function initialPayment({db,event,get,collection,policy,now,expectedAccount,privateDigestKey,env,fetcher}){
 const id=event.data.object.id;
 if(!valid(id,'cs_live_'))return stop('reconciliation_required');
 const a=await db.prepare(`SELECT a.*,m.environment,m.mode FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE a.provider_session_id=?`).bind(id).first();
 if(!validAttempt(a)||!['open','completed'].includes(a.state))return stop('reconciliation_required');
 const price=verifiedLivePricePolicy(policy)?.find(p=>p.plan===a.plan_key);
 if(!price||price.amountMinor!==a.amount_minor||price.providerPriceId!==a.provider_price_id)return stop('reconciliation_required');
 const s=await get('checkout/sessions/'+id);
 if(!obj(s,id,'checkout.session')||!matchesMetadata(s,a)||s.client_reference_id!==a.id||s.mode!=='subscription'||s.status!=='complete'||s.currency!=='usd'||s.automatic_tax?.enabled!==true||s.amount_subtotal!==a.amount_minor)return stop('reconciliation_required');
 if(s.payment_status==='unpaid'&&event.type==='checkout.session.completed')return stop('awaiting_payment');
 if(s.payment_status!=='paid'||!valid(s.customer,'cus_')||!valid(s.subscription,'sub_')||!valid(s.invoice,'in_'))return stop('reconciliation_required');
 const [sub,inv]=await Promise.all([get('subscriptions/'+s.subscription),get('invoices/'+s.invoice)]);
 if(!obj(sub,s.subscription,'subscription')||!matchesMetadata(sub,a)||!obj(inv,s.invoice,'invoice')||
   !await verifyKyPaidAddress({db,attempt:a,invoice:inv,session:s,providerAccount:expectedAccount,privateDigestKey}))return stop('reconciliation_required');
 const verified=await verifyLiveStripeTaxedInvoicePayment({get,sub,inv,invoiceId:s.invoice,customerId:s.customer,billingReason:'subscription_create'},{expectedPriceId:a.provider_price_id,expectedBaseMinor:a.amount_minor,checkoutSession:s,reviewedCollectionRegions:collection,reviewedZeroTaxRules:[]});
 // Initial settlement/entitlement requires an independently read, indefinite
 // provider-side hold. This POST (if needed) only pauses future collection;
 // it neither charges a card nor releases a draft invoice.
 if(!verified||!await ensureLiveKyRenewalHold({env,attempt:a,customerId:s.customer,subscriptionId:s.subscription,subscription:sub,verified,get,fetcher}))return stop('renewal_hold_required');
 return applySnapshot({db,a,event,verified,customerId:s.customer,subscriptionId:s.subscription,initial:true,previousEnd:null,now});
}

async function renewalPayment({db,event,get,collection,now,expectedAccount,privateDigestKey}){
 const id=event.data.object.id;
 if(!valid(id,'in_'))return stop('reconciliation_required');
 const inv=await get('invoices/'+id);
 if(!obj(inv,id,'invoice'))return stop('reconciliation_required');
 const sid=inv.parent?.subscription_details?.subscription,cid=inv.customer;
 if(inv.parent?.type!=='subscription_details'||!valid(sid,'sub_')||!valid(cid,'cus_'))return stop('reconciliation_required');
 if(inv.billing_reason==='subscription_create'){
  // An initial invoice is not the authority to activate; only the initial
  // session event can do that. Match the already recorded tax invoice first.
  const recorded=await db.prepare(`SELECT t.event_id FROM subscription_tax_payments t JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
    WHERE t.invoice_id=? AND t.subscription_id=? AND t.customer_id=? AND t.kind='initial' AND m.environment='live' AND m.mode=?`).bind(id,sid,cid,taxMode).first();
  return stop(recorded?'initial_invoice_ignored':'reconciliation_required');
 }
 if(inv.billing_reason!=='subscription_cycle')return stop('reconciliation_required');
 const a=await db.prepare(`SELECT a.*,m.environment,m.mode,b.period_end,b.provider_customer_id,b.provider_subscription_id,b.status AS billing_status,b.plan_key AS billing_plan
 FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id
 JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE b.provider_subscription_id=?`).bind(sid).first();
 if(!validAttempt(a)||a.state!=='completed'||a.provider_subscription_id!==sid||a.provider_customer_id!==cid||a.billing_plan!==a.plan_key||a.billing_status!=='active'||!time(a.period_end))return stop('reconciliation_required');
 const sub=await get('subscriptions/'+sid);
 if(!obj(sub,sid,'subscription')||!matchesMetadata(sub,a)||!indefiniteKyRenewalHold(sub)||
  !await verifyKyPaidAddress({db,attempt:a,invoice:inv,providerAccount:expectedAccount,privateDigestKey}))return stop('reconciliation_required');
 const verified=await verifyLiveStripeTaxedInvoicePayment({get,sub,inv,invoiceId:id,customerId:cid,billingReason:'subscription_cycle'},{expectedPriceId:a.provider_price_id,expectedBaseMinor:a.amount_minor,checkoutSession:null,reviewedCollectionRegions:collection,reviewedZeroTaxRules:[]});
 return applySnapshot({db,a,event,verified,customerId:cid,subscriptionId:sid,initial:false,previousEnd:a.period_end,now});
}

export async function reconcileLiveTaxPaidEvent({env,request,rawBody,signature,now,fetcher=fetch}){
 try{
  // Verify a signed live event before database or network access.
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return stop('invalid_signature');
  if(!initialTypes.has(event.type)&&event.type!=='invoice.paid')return stop('unsupported_event');
  const cfg=await gatedConfig(env,request);
  if(!cfg)return stop('live_tax_reconciliation_disabled');
  const replay=await eventReplay(cfg.db,event);
  if(replay)return stop(replay==='already_applied'?replay:'reconciliation_required');
  const privateDigestKey=kyDigestKey(env);
  if(!privateDigestKey)return stop('kentucky_admission_required');
  const get=await liveTaxReader({...cfg,fetcher});
  return initialTypes.has(event.type)?await initialPayment({...cfg,event,get,policy:env.LIVE_SUBSCRIPTION_POLICY,now,privateDigestKey,env,fetcher}):await renewalPayment({...cfg,event,get,now,privateDigestKey});
 }catch{return stop('reconciliation_required');}
}
