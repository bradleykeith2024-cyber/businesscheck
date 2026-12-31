// Draft-only: read-only Stripe verification and atomic local refund accounting.
// A trusted operator configures independently reviewed exact tax report evidence.
// No live refund, tax reversal, route, or schema deployment is initiated.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {stripeId,taxMode} from './stripe-tax-sandbox-checkout.js';
import {verifyFullTaxedRefund} from './stripe-tax-refund-evidence.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';

const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const negative=v=>Number.isSafeInteger(v)&&v<0;
const parse=v=>{if(typeof v!=='string'||v.length>8192)return null;try{return JSON.parse(v);}catch{return null;}};
const stop=(status=503)=>({status,completed:false});
const success=(alreadyCompleted=false)=>({status:200,completed:true,alreadyCompleted});
const receiptKeys=['reviewId','invoiceId','refundId','reportReference','reportKind','environment','currency','country','region','reversedBaseMinor','reversedTaxMinor','reversedGrossMinor','reviewedBy','verifiedAt'];

// Configuration must be curated only by the trusted operator after reviewing
// the exact transaction in the expected live account. Browser input is never an
// evidence source. Do not put secrets, names, addresses, or raw CSV here.
export function checkedLiveReceiptConfig(raw,expected){
 const x=parse(raw);
 if(!x||Object.keys(x).length!==2||x.expectedAccountId!==expected||!stripeId(expected,'acct_')||!Array.isArray(x.receipts)||x.receipts.length<1||x.receipts.length>3)return null;
 const valid=r=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===receiptKeys.length&&receiptKeys.every(k=>Object.hasOwn(r,k))&&
  id(r.reviewId)&&stripeId(r.invoiceId,'in_')&&stripeId(r.refundId,'re_')&&id(r.reportReference)&&r.reportKind==='refund'&&r.environment==='live'&&
  r.currency==='USD'&&r.country==='US'&&r.region==='KY'&&[-1900,-4900].includes(r.reversedBaseMinor)&&negative(r.reversedTaxMinor)&&negative(r.reversedGrossMinor)&&
  r.reversedGrossMinor===r.reversedBaseMinor+r.reversedTaxMinor&&local(r.reviewedBy)&&time(r.verifiedAt);
 if(!x.receipts.every(valid)||!['reviewId','invoiceId','refundId','reportReference'].every(k=>new Set(x.receipts.map(r=>r[k])).size===x.receipts.length))return null;
 return x.receipts;
}
export async function liveTaxRefundSchemaVerified(db){
 if(await taxSandboxSchema(db)!=='installed')return false;
 const r=await db.prepare(`SELECT
 (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('live_tax_refund_observations','live_tax_refund_receipts')) AS tables,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('live_tax_refund_observation_guard','live_tax_refund_observation_no_update','live_tax_refund_observation_no_delete','live_tax_refund_receipt_guard','live_tax_refund_receipt_no_update','live_tax_refund_receipt_no_delete','live_tax_refund_receipt_apply')) AS guards,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name='tax_refund_completion_requires_review' AND instr(sql,'live_tax_refund_receipts')>0) AS replacement`).bind().first();
 return r?.tables===2&&r?.guards===7&&r?.replacement===1;
}
async function selectedRecord(db,review){
 return db.prepare(`SELECT t.*,o.review_id,o.refund_id,o.event_id AS refund_event_id,o.observed_at,o.provider_account_id,o.charge_id,o.refund_created_at,o.invoice_id AS observed_invoice_id,
 o.base_minor AS observed_base_minor,o.tax_minor AS observed_tax_minor,o.gross_minor AS observed_gross_minor,
 a.account_id,a.workspace_id,p.refunded_minor,r.status AS review_status,ap.approved_at,ap.approved_by
 FROM live_tax_refund_observations o
 JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
 JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id
 JOIN customer_refund_requests q ON q.review_id=o.review_id AND q.payment_id=t.payment_id AND q.account_id=a.account_id AND q.workspace_id=a.workspace_id
 JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=t.payment_id AND r.workspace_id=a.workspace_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id AND ap.requested_at=q.requested_at
 WHERE o.review_id=? AND m.environment='live' AND m.mode='stripe_automatic_exclusive' AND t.kind='initial'
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_live_'
 AND p.status='succeeded' AND p.currency='USD' AND p.purpose='subscription' AND p.gross_minor=t.gross_minor
 AND q.category='satisfaction' AND r.reason_category='satisfaction' AND ap.approved_by<>q.account_id`).bind(review).first();
}
function matches(r,receipt,actor,expected,now){
 return r&&r.provider_account_id===expected&&r.account_id!==actor&&actor===receipt.reviewedBy&&
  r.review_id===receipt.reviewId&&r.invoice_id===receipt.invoiceId&&r.observed_invoice_id===receipt.invoiceId&&r.refund_id===receipt.refundId&&
  stripeId(r.payment_id,'pi_')&&stripeId(r.subscription_id,'sub_')&&stripeId(r.refund_event_id,'evt_')&&
  r.currency===receipt.currency&&r.country===receipt.country&&r.region===receipt.region&&r.base_minor===-receipt.reversedBaseMinor&&r.tax_minor===-receipt.reversedTaxMinor&&
  r.gross_minor===-receipt.reversedGrossMinor&&r.observed_base_minor===r.base_minor&&r.observed_tax_minor===r.tax_minor&&r.observed_gross_minor===r.gross_minor&&
  time(r.observed_at)&&time(r.approved_at)&&time(receipt.verifiedAt)&&receipt.verifiedAt>=r.observed_at&&receipt.verifiedAt<=now&&now-receipt.verifiedAt<=86400;
}
async function confirmedCompletion(db,r,receipt,actor){
 const x=await db.prepare(`SELECT c.review_id,c.payment_id,c.provider_refund_id,c.event_id,c.amount_minor,c.account_id,
 e.report_reference,e.invoice_id,e.reviewed_by,e.reversed_base_minor,e.reversed_tax_minor,e.reversed_gross_minor,o.refund_created_at,e.recorded_at AS reviewed_at,e.verified_at,e.provider_account_id,
 c.completed_at,c.recorded_at,p.refunded_minor,q.status,
 (SELECT COUNT(*) FROM account_restrictions ar WHERE ar.review_id=c.review_id AND ar.account_id=c.account_id AND ar.reason='satisfaction_refund') AS restrictions,
 (SELECT COUNT(*) FROM admin_audit au WHERE au.id='live-tax-report-review:'||c.review_id AND au.actor_id=e.reviewed_by AND au.action='verify_live_tax_refund_receipt') AS audit
 FROM live_tax_refund_receipts e
 JOIN live_tax_refund_observations o ON o.payment_id=e.payment_id
 JOIN satisfaction_refund_completions c ON c.review_id=e.review_id AND c.payment_id=e.payment_id
 JOIN payment_ledger p ON p.provider_payment_id=c.payment_id
 JOIN refund_reviews q ON q.id=c.review_id
 WHERE e.review_id=?`).bind(receipt.reviewId).first();
 if(!x)return false;
 return x.review_id===r.review_id&&x.payment_id===r.payment_id&&x.provider_refund_id===r.refund_id&&x.event_id===r.refund_event_id&&x.amount_minor===r.gross_minor&&x.account_id===r.account_id&&
  x.provider_account_id===r.provider_account_id&&x.verified_at===receipt.verifiedAt&&x.report_reference===receipt.reportReference&&x.invoice_id===receipt.invoiceId&&x.reviewed_by===actor&&x.reversed_base_minor===receipt.reversedBaseMinor&&x.reversed_tax_minor===receipt.reversedTaxMinor&&
  x.reversed_gross_minor===receipt.reversedGrossMinor&&x.completed_at===x.refund_created_at&&x.recorded_at===x.reviewed_at&&x.refunded_minor===r.gross_minor&&x.status==='completed'&&x.restrictions===1&&x.audit===1;
}
// The route supplies reviewId only. Clock/fetcher injection is for fictional
// tests, never derived from the HTTP request. No route exposes the completion operation.
export async function completeLiveTaxRefund({request,env,reviewId,clock=()=>Math.floor(Date.now()/1000),fetcher=fetch}){
 try{
  if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.LIVE_TAX_REFUND_COMPLETION_ENABLED!=='true'||env.LIVE_TAX_REFUND_OBSERVATION_ENABLED!=='true'||
   env.LIVE_TAX_REFUND_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_MODE!==taxMode||
   env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||request.method!=='POST'||new URL(request.url).origin!==PUBLIC_ORIGIN)return stop();
  if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return stop(403);
  if(!id(reviewId))return stop(400);
  const now=clock(),cfg=await liveWebhookConfig(request,env);
  if(!time(now)||!cfg)return stop();
  const {db,accountId:expected}=cfg, actor=await authenticatedAccount(db,request,now);
  if(!actor)return stop(401);
  const operators=parse(env.LIVE_TAX_REFUND_OPERATOR_ACCOUNTS);
  if(!Array.isArray(operators)||operators.length<1||operators.length>10||!operators.every(local)||new Set(operators).size!==operators.length||!operators.includes(actor))return stop(403);
  const receipts=checkedLiveReceiptConfig(env.LIVE_TAX_REFUND_REVIEWED_RECEIPTS,expected);
  if(!receipts||!await liveTaxRefundSchemaVerified(db))return stop();
  const receipt=receipts.find(r=>r.reviewId===reviewId);
  if(!receipt||receipt.reviewedBy!==actor)return stop(409);
  const r=await selectedRecord(db,reviewId);
  if(!matches(r,receipt,actor,expected,now))return stop(409);
  if(r.review_status==='completed')return await confirmedCompletion(db,r,receipt,actor)?success(true):stop(409);
  if(r.review_status!=='approved'||r.refunded_minor!==0)return stop(409);
  // No caller-provided provider IDs; the durable observation determines
  // the exact Stripe objects. Reader verifies live account and word-for-word
  // provider identity; full monetary verification is independent of receipt.
  const get=await liveStripeReader({...cfg,fetcher});
  const refund=await get('refunds/'+r.refund_id);
  if(refund?.id!==r.refund_id||refund.payment_intent!==r.payment_id||refund.charge!==r.charge_id||!stripeId(refund.charge,'ch_'))return stop(409);
  const [invoice,paymentIntent,charge,subscription]=await Promise.all([get('invoices/'+r.invoice_id),get('payment_intents/'+r.payment_id),get('charges/'+refund.charge),get('subscriptions/'+r.subscription_id)]);
  const writeAt=clock();
  if(!time(writeAt)||writeAt<now||writeAt-now>60||await authenticatedAccount(db,request,writeAt)!==actor||!matches(r,receipt,actor,expected,writeAt)||!time(refund.created)||refund.created!==r.refund_created_at||refund.created>r.observed_at||refund.created<r.approved_at||
   subscription.metadata?.purpose!=='subscription'||subscription.metadata?.tax_mode!==taxMode||subscription.metadata?.checkout_id!==r.attempt_id||subscription.metadata?.workspace_id!==r.workspace_id||subscription.automatic_tax?.enabled!==true||
   !verifyFullTaxedRefund({record:r,invoice,paymentIntent,charge,refund,subscription,live:true,now:writeAt}))return stop(409);
  // Recheck session during the atomic INSERT as well as before provider reads.
  // A revoked/expired/permanent-banned reviewer cannot complete a refund.
  const tokenHash=await sessionHash(readSessionToken(request));
  if(!tokenHash)return stop(401);
  try{
   const result=await db.prepare(`INSERT INTO live_tax_refund_receipts(payment_id,review_id,invoice_id,refund_id,provider_account_id,report_reference,reversed_base_minor,reversed_tax_minor,reversed_gross_minor,reviewed_by,verified_at,recorded_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?
    WHERE EXISTS(SELECT 1 FROM account_sessions s WHERE s.token_hash=? AND s.account_id=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>?
     AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.account_id=s.account_id AND ar.kind='permanent' AND ar.revoked_at IS NULL AND ar.starts_at<=?))
    RETURNING payment_id,review_id,refund_id`).bind(r.payment_id,r.review_id,r.invoice_id,r.refund_id,expected,receipt.reportReference,receipt.reversedBaseMinor,receipt.reversedTaxMinor,receipt.reversedGrossMinor,actor,receipt.verifiedAt,writeAt,tokenHash,actor,writeAt,writeAt,writeAt).run();
   if(confirmedBillingWrite(result,{payment_id:r.payment_id,review_id:r.review_id,refund_id:r.refund_id})&&await confirmedCompletion(db,r,receipt,actor))return success();
  }catch{/* ambiguous result: read exact completion once, never repeat write */}
  return await confirmedCompletion(db,r,receipt,actor)?success(true):stop(409);
 }catch{return stop();}
}

// Internal only, called after the webhook signature, account and current
// refund have already been verified. A completed local accounting record
// must still match the exact current provider evidence before acknowledgement.
export async function confirmCompletedLiveRefundEvent({db,accountId,event,get,refund,now}){
 try{
  const o=await db.prepare('SELECT * FROM live_tax_refund_observations WHERE payment_id=? AND refund_id=? AND charge_id=? AND provider_account_id=?').bind(refund.payment_intent,refund.id,refund.charge,accountId).first();
  if(!o||o.refund_created_at!==refund.created)return false;
  const conflict=await db.prepare('SELECT event_type FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(conflict&&(event.id!==o.event_id||conflict.event_type!=='satisfaction_refund_completed'))return false;
  const r=await selectedRecord(db,o.review_id);
  if(!r||r.review_status!=='completed'||r.refunded_minor!==r.gross_minor||r.provider_account_id!==accountId||r.currency!=='USD'||r.country!=='US'||r.region!=='KY')return false;
  const e=await db.prepare('SELECT * FROM live_tax_refund_receipts WHERE payment_id=? AND review_id=?').bind(r.payment_id,r.review_id).first();
  if(!e||e.reviewed_by===r.account_id||e.reversed_base_minor!==-r.base_minor||e.reversed_tax_minor!==-r.tax_minor||e.reversed_gross_minor!==-r.gross_minor||
   e.verified_at<o.observed_at||!await confirmedCompletion(db,r,{reviewId:r.review_id,invoiceId:r.invoice_id,reportReference:e.report_reference,
   reversedBaseMinor:e.reversed_base_minor,reversedTaxMinor:e.reversed_tax_minor,reversedGrossMinor:e.reversed_gross_minor,verifiedAt:e.verified_at},e.reviewed_by))return false;
  const [invoice,paymentIntent,charge,subscription]=await Promise.all([get('invoices/'+r.invoice_id),get('payment_intents/'+r.payment_id),get('charges/'+refund.charge),get('subscriptions/'+r.subscription_id)]);
  if(subscription.metadata?.purpose!=='subscription'||subscription.metadata?.tax_mode!==taxMode||subscription.metadata?.checkout_id!==r.attempt_id||subscription.metadata?.workspace_id!==r.workspace_id||subscription.automatic_tax?.enabled!==true)return false;
  // Reverify the original gross against the exact immutable completed record;
  // the verifier's precondition models the original pre-completion ledger.
  return !!verifyFullTaxedRefund({record:{...r,refunded_minor:0},invoice,paymentIntent,charge,refund,subscription,live:true,now});
 }catch{return false;}
}
