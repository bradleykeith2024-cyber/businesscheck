// Staging-only completion adapter. Does not issue funds, cancel subscriptions,
// reverse tax, or fetch a receipt identifier from a browser. The provider
// dashboard receipt is independently reviewed and provisioned in private
// server configuration only. This is not an automated Tax-report API claim.
import {sandboxRequestOrigin,sandboxMarkerVerified,sandboxAdminAllowed} from './sandbox-access.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {controlledTaxPair,stripeId,taxMode,taxSandboxReader} from './stripe-tax-sandbox-checkout.js';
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
// the exact transaction in the expected sandbox. Browser input is never an
// evidence source. Do not put secrets, names, addresses, or raw CSV here.
export function checkedSandboxReceiptConfig(raw,expected){
 const x=parse(raw);
 if(!x||Object.keys(x).length!==2||x.expectedAccountId!==expected||!stripeId(expected,'acct_')||!Array.isArray(x.receipts)||x.receipts.length<1||x.receipts.length>3)return null;
 const valid=r=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).length===receiptKeys.length&&receiptKeys.every(k=>Object.hasOwn(r,k))&&
  id(r.reviewId)&&stripeId(r.invoiceId,'in_')&&stripeId(r.refundId,'re_')&&id(r.reportReference)&&r.reportKind==='refund'&&r.environment==='sandbox'&&
  r.currency==='USD'&&r.country==='US'&&r.region==='KY'&&[-1900,-4900].includes(r.reversedBaseMinor)&&negative(r.reversedTaxMinor)&&negative(r.reversedGrossMinor)&&
  r.reversedGrossMinor===r.reversedBaseMinor+r.reversedTaxMinor&&local(r.reviewedBy)&&time(r.verifiedAt);
 if(!x.receipts.every(valid)||!['reviewId','invoiceId','refundId','reportReference'].every(k=>new Set(x.receipts.map(r=>r[k])).size===x.receipts.length))return null;
 return x.receipts;
}
export async function taxCompletionSchemaVerified(db){
 if(await taxSandboxSchema(db)!=='installed')return false;
 const r=await db.prepare(`SELECT
 (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='sandbox_tax_refund_completion_evidence') AS tables,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('sandbox_tax_completion_evidence_guard','sandbox_tax_completion_evidence_no_update','sandbox_tax_completion_evidence_no_delete','sandbox_tax_completion_evidence_apply')) AS guards,
 (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name='tax_refund_completion_requires_review' AND instr(sql,'sandbox_tax_refund_completion_evidence')>0) AS replacement`).bind().first();
 return r?.tables===1&&r?.guards===4&&r?.replacement===1;
}
async function selectedRecord(db,review){
 return db.prepare(`SELECT t.*,o.review_id,o.refund_id,o.event_id AS refund_event_id,o.observed_at,o.invoice_id AS observed_invoice_id,
 o.base_minor AS observed_base_minor,o.tax_minor AS observed_tax_minor,o.gross_minor AS observed_gross_minor,
 a.account_id,a.workspace_id,p.refunded_minor,r.status AS review_status,ap.approved_at,ap.approved_by
 FROM sandbox_tax_refund_observations o
 JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
 JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id
 JOIN customer_refund_requests q ON q.review_id=o.review_id AND q.payment_id=t.payment_id AND q.account_id=a.account_id AND q.workspace_id=a.workspace_id
 JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=t.payment_id AND r.workspace_id=a.workspace_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id AND ap.requested_at=q.requested_at
 WHERE o.review_id=? AND m.environment='sandbox' AND m.mode='stripe_automatic_exclusive' AND t.kind='initial'
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_test_'
 AND p.status='succeeded' AND p.currency='USD' AND p.purpose='subscription' AND p.gross_minor=t.gross_minor
 AND q.category='satisfaction' AND r.reason_category='satisfaction' AND ap.approved_by<>q.account_id`).bind(review).first();
}
function matches(r,receipt,actor,pairs,now){
 return r&&controlledTaxPair(pairs,r.account_id,r.workspace_id)&&r.account_id!==actor&&actor===receipt.reviewedBy&&
  r.review_id===receipt.reviewId&&r.invoice_id===receipt.invoiceId&&r.observed_invoice_id===receipt.invoiceId&&r.refund_id===receipt.refundId&&
  stripeId(r.payment_id,'pi_')&&stripeId(r.subscription_id,'sub_')&&stripeId(r.refund_event_id,'evt_')&&
  r.currency===receipt.currency&&r.country===receipt.country&&r.region===receipt.region&&r.base_minor===-receipt.reversedBaseMinor&&r.tax_minor===-receipt.reversedTaxMinor&&
  r.gross_minor===-receipt.reversedGrossMinor&&r.observed_base_minor===r.base_minor&&r.observed_tax_minor===r.tax_minor&&r.observed_gross_minor===r.gross_minor&&
  time(r.observed_at)&&time(r.approved_at)&&time(receipt.verifiedAt)&&receipt.verifiedAt>=r.observed_at&&receipt.verifiedAt<=now&&now-receipt.verifiedAt<=86400;
}
async function confirmedCompletion(db,r,receipt,actor){
 const x=await db.prepare(`SELECT c.review_id,c.payment_id,c.provider_refund_id,c.event_id,c.amount_minor,c.account_id,
 e.report_reference,e.invoice_id,e.reviewed_by,e.reversed_base_minor,e.reversed_tax_minor,e.reversed_gross_minor,e.refund_created_at,e.reviewed_at,
 c.completed_at,c.recorded_at,p.refunded_minor,q.status,
 (SELECT COUNT(*) FROM account_restrictions ar WHERE ar.review_id=c.review_id AND ar.account_id=c.account_id AND ar.reason='satisfaction_refund') AS restrictions,
 (SELECT COUNT(*) FROM admin_audit au WHERE au.id='sandbox-tax-report-review:'||c.review_id AND au.actor_id=e.reviewed_by AND au.action='verify_sandbox_tax_refund_receipt') AS audit
 FROM sandbox_tax_refund_completion_evidence e
 JOIN satisfaction_refund_completions c ON c.review_id=e.review_id AND c.payment_id=e.payment_id
 JOIN payment_ledger p ON p.provider_payment_id=c.payment_id
 JOIN refund_reviews q ON q.id=c.review_id
 WHERE e.review_id=?`).bind(receipt.reviewId).first();
 if(!x)return false;
 return x.review_id===r.review_id&&x.payment_id===r.payment_id&&x.provider_refund_id===r.refund_id&&x.event_id===r.refund_event_id&&x.amount_minor===r.gross_minor&&x.account_id===r.account_id&&
  x.report_reference===receipt.reportReference&&x.invoice_id===receipt.invoiceId&&x.reviewed_by===actor&&x.reversed_base_minor===receipt.reversedBaseMinor&&x.reversed_tax_minor===receipt.reversedTaxMinor&&
  x.reversed_gross_minor===receipt.reversedGrossMinor&&x.completed_at===x.refund_created_at&&x.recorded_at===x.reviewed_at&&x.refunded_minor===r.gross_minor&&x.status==='completed'&&x.restrictions===1&&x.audit===1;
}
// The route supplies reviewId only. Clock/fetcher injection is for fictional
// tests, never derived from the HTTP request. No new checkout while this flag
// is enabled, and no access on the production or preview origin.
export async function completeTaxSandboxRefund({request,env,reviewId,clock=()=>Math.floor(Date.now()/1000),fetcher=fetch}){
 try{
  if(env.PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_MODE!==taxMode)return stop();
  const origin=sandboxRequestOrigin(request,env);
  if(!origin||request.method!=='POST')return stop();
  if(request.headers.get('Origin')!==origin)return stop(403);
  if(!id(reviewId))return stop(400);
  const now=clock(),db=env.DB;
  if(!time(now)||!await sandboxMarkerVerified(db,origin))return stop();
  const actor=await authenticatedAccount(db,request,now);
  if(!actor)return stop(401);
  if(!sandboxAdminAllowed(env,actor,{requireAdminEnabled:true}))return stop(403);
  const secret=env.STRIPE_TEST_SECRET,expected=env.STRIPE_TEST_EXPECTED_ACCOUNT_ID;
  const receipts=checkedSandboxReceiptConfig(env.PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS,expected),pairs=parse(env.PAYMENT_SANDBOX_TAX_TEST_PAIRS);
  if(!receipts||!Array.isArray(pairs)||!pairs.length||!controlledTaxPair(pairs,pairs[0]?.account,pairs[0]?.workspace)||!/^sk_test_[A-Za-z0-9_]+$/.test(secret??'')||!await taxCompletionSchemaVerified(db))return stop();
  const receipt=receipts.find(r=>r.reviewId===reviewId);
  if(!receipt||receipt.reviewedBy!==actor)return stop(409);
  const r=await selectedRecord(db,reviewId);
  if(!matches(r,receipt,actor,pairs,now))return stop(409);
  if(r.review_status==='completed')return await confirmedCompletion(db,r,receipt,actor)?success(true):stop(409);
  if(r.review_status!=='approved'||r.refunded_minor!==0)return stop(409);
  // No caller-provided provider IDs; the durable observation determines
  // the exact Stripe objects. Reader verifies test account and word-for-word
  // provider identity; full monetary verification is independent of receipt.
  const get=await taxSandboxReader({secret,expectedAccountId:expected,fetcher});
  const refund=await get('refunds/'+r.refund_id);
  if(refund?.id!==r.refund_id||refund.payment_intent!==r.payment_id||!stripeId(refund.charge,'ch_'))return stop(409);
  const [invoice,paymentIntent,charge,subscription]=await Promise.all([get('invoices/'+r.invoice_id),get('payment_intents/'+r.payment_id),get('charges/'+refund.charge),get('subscriptions/'+r.subscription_id)]);
  const writeAt=clock();
  if(!time(writeAt)||writeAt<now||!matches(r,receipt,actor,pairs,writeAt)||!time(refund.created)||refund.created>r.observed_at||refund.created<r.approved_at||
   !verifyFullTaxedRefund({record:r,invoice,paymentIntent,charge,refund,subscription,live:false,now:writeAt}))return stop(409);
  // Recheck session during the atomic INSERT as well as before provider reads.
  // A revoked/expired/permanent-banned reviewer cannot complete a refund.
  const tokenHash=await sessionHash(readSessionToken(request));
  if(!tokenHash)return stop(401);
  try{
   const result=await db.prepare(`INSERT INTO sandbox_tax_refund_completion_evidence(payment_id,review_id,invoice_id,refund_id,report_reference,report_kind,environment,currency,country,region,reversed_base_minor,reversed_tax_minor,reversed_gross_minor,refund_created_at,reviewed_by,reviewed_at)
    SELECT ?,?,?,?,?,'refund','sandbox','USD','US','KY',?,?,?,?,?,?
    WHERE EXISTS(SELECT 1 FROM account_sessions s WHERE s.token_hash=? AND s.account_id=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>?
     AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.account_id=s.account_id AND ar.kind='permanent' AND ar.revoked_at IS NULL AND ar.starts_at<=?))
    RETURNING payment_id,review_id,refund_id`).bind(r.payment_id,r.review_id,r.invoice_id,r.refund_id,receipt.reportReference,receipt.reversedBaseMinor,receipt.reversedTaxMinor,receipt.reversedGrossMinor,refund.created,actor,writeAt,tokenHash,actor,writeAt,writeAt,writeAt).run();
   if(confirmedBillingWrite(result,{payment_id:r.payment_id,review_id:r.review_id,refund_id:r.refund_id})&&await confirmedCompletion(db,r,receipt,actor))return success();
  }catch{/* ambiguous result: read exact completion once, never repeat write */}
  return await confirmedCompletion(db,r,receipt,actor)?success(true):stop(409);
 }catch{return stop();}
}
