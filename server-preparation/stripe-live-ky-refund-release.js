// Draft-only privileged cancellation and gross refund adapter; no route,
// scheduler, provider credentials or remote migration enabled by this code.
// Signed monetary observation + independently reviewed tax report still own
// accounting, restriction and entitlement changes. Never retry ambiguous writes.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {liveTaxRefundSchemaVerified} from './stripe-live-tax-refund-completion.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {indefiniteKyRenewalHold} from './stripe-live-ky-renewal-hold.js';
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const wall=()=>Math.floor(Date.now()/1000);
const stop=(reason='refund_release_unavailable')=>({advanced:false,completed:false,reason});
const ok=reason=>({advanced:true,completed:false,reason});
const typed=(o,t,v)=>o?.object===t&&o.id===v&&o.livemode===true;
const exactList=(o,n)=>o?.object==='list'&&o.has_more===false&&Array.isArray(o.data)&&o.data.length===n;
const mode='stripe_automatic_exclusive';
const flags=['CUSTOMER_AUTH_ENABLED','LIVE_KY_REFUND_EXECUTION_ENABLED','LIVE_KY_REFUND_RELEASE_READY','LIVE_KY_RELEASE_MONITOR_READY','LIVE_TAX_REFUND_COMPLETION_ENABLED','LIVE_TAX_REFUND_OBSERVATION_ENABLED','LIVE_TAX_REFUND_RECONCILIATION_ENABLED','LIVE_TAX_RECONCILIATION_ENABLED','LIVE_WEBHOOK_RECONCILIATION_ENABLED'];
function operators(env,request){
 try{
  const ops=JSON.parse(env.LIVE_KY_REFUND_EXECUTION_OPERATORS??'null');
  return flags.every(k=>env[k]==='true')&&env.LIVE_TAX_MODE===mode&&env.LIVE_TAX_ADMISSION_SCOPE==='kentucky_only'&&
   request.method==='POST'&&new URL(request.url).origin===PUBLIC_ORIGIN&&request.headers.get('Origin')===PUBLIC_ORIGIN&&
   Array.isArray(ops)&&ops.length>=1&&ops.length<=10&&ops.every(local)&&new Set(ops).size===ops.length?ops:null;
 }catch{return null;}
}
export async function liveKyRefundReleaseSchema(db){
 if(!await liveTaxRefundSchemaVerified(db))return false;
 const s=await db.prepare(`SELECT
 (SELECT COUNT(*) FROM sqlite_master WHERE type='view' AND name='live_ky_refund_release_eligible') AS v,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('live_ky_refund_releases','live_ky_renewal_releases')) AS tables,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('live_ky_refund_release_insert_guard','live_ky_refund_release_update_guard','live_ky_refund_release_no_delete','live_ky_refund_release_insert_audit','live_ky_refund_release_update_audit')) AS guards`).bind().first();
 return s?.v===1&&s.tables===2&&s.guards===5;
}
async function eligible(db,review,actor,now,account){
 const r=await db.prepare('SELECT * FROM live_ky_refund_release_eligible WHERE review_id=?').bind(review).first();
 return r&&r.account_id!==actor&&r.provider_account_id===account&&local(r.account_id)&&local(r.workspace_id)&&local(r.attempt_id)&&
  id(r.payment_id,'pi_')&&id(r.invoice_id,'in_')&&id(r.subscription_id,'sub_')&&id(r.customer_id,'cus_')&&id(r.provider_session_id,'cs_live_')&&
  [-1900,-4900].includes(-r.base_minor)&&Number.isSafeInteger(r.tax_minor)&&r.tax_minor>0&&r.gross_minor===r.base_minor+r.tax_minor&&
  time(r.approved_at)&&time(r.paid_at)&&r.approved_at<=now&&now<r.period_end?r:null;
}
function same(a,b){return !!b&&['review_id','payment_id','invoice_id','subscription_id','customer_id','attempt_id','workspace_id','account_id','provider_account_id','base_minor','tax_minor','gross_minor','provider_session_id','approved_at','period_end'].every(k=>a[k]===b[k]);}
const meta=(s,r)=>s?.metadata?.checkout_id===r.attempt_id&&s.metadata.workspace_id===r.workspace_id&&s.metadata.purpose==='subscription'&&s.metadata.tax_mode===mode;
const canceled=(s,r,now)=>typed(s,'subscription',r.subscription_id)&&s.customer===r.customer_id&&meta(s,r)&&s.status==='canceled'&&time(s.ended_at)&&s.ended_at>=r.approved_at&&s.ended_at<=now;
const held=(s,r)=>typed(s,'subscription',r.subscription_id)&&s.customer===r.customer_id&&meta(s,r)&&s.status==='active'&&s.latest_invoice===r.invoice_id&&s.collection_method==='charge_automatically'&&s.cancel_at_period_end===false&&s.cancel_at===null&&s.ended_at===null&&indefiniteKyRenewalHold(s);
function headers(cfg){return {Authorization:'Bearer '+cfg.secret,'Stripe-Version':'2026-12-16.endive'};}
async function listCustomer(cfg,r,fetcher){
 // Bound queries, never accept a caller-provided path, cursor or customer.
 const c=r.customer_id;
 if(!id(c,'cus_'))throw Error('Invalid customer');
 const get=async path=>{const res=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',headers:headers(cfg),redirect:'manual',signal:AbortSignal.timeout(10000)});if(!res.ok)throw Error('Provider list unavailable');return res.json();};
 return Promise.all([get('subscriptions?customer='+c+'&status=all&limit=2'),get('invoices?customer='+c+'&limit=2'),get('invoiceitems?customer='+c+'&pending=true&limit=1')]);
}
async function proof(cfg,r,phase,now,fetcher){
 const get=await liveStripeReader({...cfg,fetcher});
 const [s,inv,pi,payments,session,lists]=await Promise.all([get('subscriptions/'+r.subscription_id),get('invoices/'+r.invoice_id),
  get('payment_intents/'+r.payment_id),get('invoice_payments?invoice='+r.invoice_id+'&limit=2&status=paid'),get('checkout/sessions/'+r.provider_session_id),listCustomer(cfg,r,fetcher)]);
 const isCanceled=canceled(s,r,now);
 if(!(isCanceled||phase==='cancel'&&held(s,r))||s.automatic_tax?.enabled!==true||s.latest_invoice!==r.invoice_id)return null;
 const [subs,invs,pending]=lists;
 // Cancel can affect other customer invoices and leave pending invoice items.
 // Restrict automatic execution to the exact sole subscription/invoice and
 // zero pending items; other cases require individual human reconciliation.
 if(!exactList(subs,1)||!typed(subs.data[0],'subscription',r.subscription_id)||subs.data[0].customer!==r.customer_id||subs.data[0].status!==s.status||
  !exactList(invs,1)||!typed(invs.data[0],'invoice',r.invoice_id)||invs.data[0].customer!==r.customer_id||invs.data[0].status!=='paid'||!exactList(pending,0))return null;
 const p=exactList(payments,1)?payments.data[0]:null;
 if(!typed(session,'checkout.session',r.provider_session_id)||session.status!=='complete'||session.payment_status!=='paid'||session.mode!=='subscription'||!meta(session,r)||
  session.customer!==r.customer_id||session.subscription!==r.subscription_id||session.invoice!==r.invoice_id||session.amount_total!==r.gross_minor||session.amount_subtotal!==r.base_minor||
  !typed(inv,'invoice',r.invoice_id)||inv.customer!==r.customer_id||inv.parent?.subscription_details?.subscription!==r.subscription_id||
  inv.billing_reason!=='subscription_create'||inv.status!=='paid'||inv.currency!=='usd'||inv.automatic_tax?.enabled!==true||
  inv.subtotal_excluding_tax!==r.base_minor||inv.total_excluding_tax!==r.base_minor||inv.total!==r.gross_minor||inv.amount_paid!==r.gross_minor||inv.amount_remaining!==0||
  inv.pre_payment_credit_notes_amount!==0||inv.post_payment_credit_notes_amount!==0||
  p?.object!=='invoice_payment'||p.livemode!==true||p.invoice!==r.invoice_id||p.status!=='paid'||p.currency!=='usd'||p.amount_paid!==r.gross_minor||
  p.payment?.type!=='payment_intent'||p.payment.payment_intent!==r.payment_id||p.status_transitions?.paid_at!==r.paid_at||
  !typed(pi,'payment_intent',r.payment_id)||pi.customer!==r.customer_id||pi.status!=='succeeded'||pi.currency!=='usd'||pi.amount_received!==r.gross_minor||!id(pi.latest_charge,'ch_'))return null;
 const c=await get('charges/'+pi.latest_charge);
 if(!typed(c,'charge',pi.latest_charge)||c.customer!==r.customer_id||c.payment_intent!==r.payment_id||c.currency!=='usd'||c.amount!==r.gross_minor||c.amount_captured!==r.gross_minor||
  c.paid!==true||c.captured!==true||c.refunded!==false||c.amount_refunded!==0||c.disputed!==false||c.payment_method_details?.type!=='card')return null;
 return {chargeId:c.id,canceledAt:isCanceled?s.ended_at:null,get};
}
const sessionCheck=`EXISTS(SELECT 1 FROM account_sessions s WHERE s.token_hash=? AND s.account_id=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>?)
 AND NOT EXISTS(SELECT 1 FROM account_restrictions x WHERE x.account_id=? AND x.kind='permanent' AND x.revoked_at IS NULL AND x.starts_at<=?)`;
async function claim(db,r,p,phase,actor,token,now){
 const session=[token,actor,now,now,actor,now];
 let result;
 if(phase==='cancel')result=await db.prepare(`INSERT INTO live_ky_refund_releases(review_id,payment_id,invoice_id,subscription_id,charge_id,provider_account_id,base_minor,tax_minor,gross_minor,actor_id,state,reserved_at,updated_at)
  SELECT ?,?,?,?,?,?,?,?,?,?,'canceling',?,? WHERE ${sessionCheck} ON CONFLICT DO NOTHING RETURNING review_id,state`).bind(r.review_id,r.payment_id,r.invoice_id,r.subscription_id,p.chargeId,r.provider_account_id,r.base_minor,r.tax_minor,r.gross_minor,actor,now,now,...session).run();
 else result=await db.prepare(`UPDATE live_ky_refund_releases SET state='refunding',actor_id=?,updated_at=? WHERE review_id=? AND state='canceled' AND payment_id=? AND invoice_id=? AND subscription_id=? AND charge_id=? AND provider_account_id=? AND base_minor=? AND tax_minor=? AND gross_minor=? AND canceled_at=? AND ${sessionCheck} RETURNING review_id,state`).bind(actor,now,r.review_id,r.payment_id,r.invoice_id,r.subscription_id,p.chargeId,r.provider_account_id,r.base_minor,r.tax_minor,r.gross_minor,p.canceledAt,...session).run();
 return confirmedBillingWrite(result,{review_id:r.review_id,state:phase==='cancel'?'canceling':'refunding'});
}
async function record(db,r,phase,state,now,extra=null){
 const from=phase==='cancel'?'canceling':'refunding';
 const result=await db.prepare(`UPDATE live_ky_refund_releases SET state=?,updated_at=?,canceled_at=COALESCE(canceled_at,?),refund_id=? WHERE review_id=? AND state=? RETURNING review_id,state`).bind(state,now,state==='canceled'?extra:null,state==='submitted'?extra:null,r.review_id,from).run();
 return confirmedBillingWrite(result,{review_id:r.review_id,state});
}
async function writeProvider(cfg,r,phase,fetcher){
 const cancel=phase==='cancel';
 const path=cancel?'subscriptions/'+r.subscription_id+'?invoice_now=false&prorate=false':'refunds';
 const response=await fetcher('https://api.stripe.com/v1/'+path,{method:cancel?'DELETE':'POST',redirect:'manual',headers:{...headers(cfg),'Content-Type':'application/x-www-form-urlencoded',...(cancel?{}:{'Idempotency-Key':'businesscheck/ky-tax-refund/'+r.review_id})},...(cancel?{}:{body:new URLSearchParams({payment_intent:r.payment_id,amount:String(r.gross_minor),reason:'requested_by_customer'}).toString()}),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Provider outcome requires individual review');
 return response.json();
}
export async function executeApprovedKyTaxRefund({env,request,reviewId,phase,confirmation,clock=wall,fetcher=fetch}={}){
 let r,claimed=false,at,actor;
 const pending=async()=>{if(claimed)try{await record(env.DB,r,phase,'uncertain',Math.max(at,clock()));}catch{}return stop('refund_reconciliation_required');};
 try{
  const ops=operators(env,request);at=clock();const start=at;
  if(!ops||!time(at)||!local(reviewId)||!['cancel','refund'].includes(phase)||confirmation!==(phase==='cancel'?'CANCEL APPROVED SUBSCRIPTION':'REFUND EXACT GROSS'))return stop();
  const cfg=await liveWebhookConfig(request,env);if(!cfg||!await liveKyRefundReleaseSchema(cfg.db))return stop();
  actor=await authenticatedAccount(cfg.db,request,at);
  const token=await sessionHash(readSessionToken(request));
  if(!token||!ops.includes(actor))return stop();
  const prior=await cfg.db.prepare('SELECT state FROM live_ky_refund_releases WHERE review_id=?').bind(reviewId).first();
  if(phase==='cancel'&&prior||phase==='refund'&&prior?.state!=='canceled')return stop('refund_reconciliation_required');
  r=await eligible(cfg.db,reviewId,actor,at,cfg.accountId);if(!r)return stop();
  const p=await proof(cfg,r,phase,at,fetcher);if(!p||phase==='refund'&&p.canceledAt===null)return stop();
  at=clock();if(!time(at)||at<start||at-start>60||await authenticatedAccount(cfg.db,request,at)!==actor||!operators(env,request)?.includes(actor)||!same(r,await eligible(cfg.db,reviewId,actor,at,cfg.accountId)))return stop();
  if(!await claim(cfg.db,r,p,phase,actor,token,at))return stop('refund_reconciliation_required');
  claimed=true;
  // The claim prevents concurrency/retry; repeat full provider and eligibility
  // proof at the write boundary. Ambiguity remains visible for manual recovery.
  const fresh=await proof(cfg,r,phase,at,fetcher);
  at=clock();
  if(!fresh||p.chargeId!==fresh.chargeId||p.canceledAt!==fresh.canceledAt||!time(at)||at<start||at-start>60||
   await authenticatedAccount(cfg.db,request,at)!==actor||!operators(env,request)?.includes(actor)||!same(r,await eligible(cfg.db,reviewId,actor,at,cfg.accountId)))return pending();
  if(phase==='cancel'){
   let ended=fresh.canceledAt;
   if(ended===null){
    const result=await writeProvider(cfg,r,phase,fetcher);at=clock();
    if(!canceled(result,r,at))return pending();
    const read=await fresh.get('subscriptions/'+r.subscription_id);at=clock();
    if(!canceled(read,r,at)||read.ended_at!==result.ended_at)return pending();
    ended=read.ended_at;
   }
   if(!await record(cfg.db,r,phase,'canceled',Math.max(at,clock()),ended))return pending();
   return ok('cancellation_verified');
  }
  const refund=await writeProvider(cfg,r,phase,fetcher);at=clock();
  if(refund?.object!=='refund'||refund.livemode===false||!id(refund.id,'re_')||refund.payment_intent!==r.payment_id||refund.charge!==fresh.chargeId||
   refund.currency!=='usd'||refund.amount!==r.gross_minor||!time(refund.created)||refund.created<fresh.canceledAt||refund.created>at||!['pending','requires_action','succeeded'].includes(refund.status))return pending();
  if(!await record(cfg.db,r,phase,'submitted',at,refund.id))return pending();
  return ok('refund_submitted_awaiting_signed_event_and_tax_report');
 }catch{return pending();}
}
