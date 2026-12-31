// Initial-payment settlement must establish the Stripe-side renewal hold.
// An indefinite keep_as_draft hold was verified using a fictional Stripe
// sandbox test clock. Never resume collection through this adapter. The
// separate invoice release scheduler may not be enabled until reviewed.
// No route directly accepts client data or triggers this operation.
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const mode='stripe_automatic_exclusive';
function exactSubscription(s,a,cid,sid){
 return s?.object==='subscription'&&s.id===sid&&s.livemode===true&&s.customer===cid&&s.status==='active'&&
  s.collection_method==='charge_automatically'&&s.cancel_at_period_end===false&&s.cancel_at===null&&s.ended_at===null&&
  s.automatic_tax?.enabled===true&&s.automatic_tax?.liability?.type==='self'&&s.metadata?.checkout_id===a.id&&
  s.metadata?.workspace_id===a.workspace_id&&s.metadata?.tax_mode===mode&&s.metadata?.purpose==='subscription';
}
export function indefiniteKyRenewalHold(s){
 return s?.pause_collection?.behavior==='keep_as_draft'&&s.pause_collection.resumes_at===null;
}
export async function ensureLiveKyRenewalHold({env,attempt,customerId,subscriptionId,subscription,verified,get,fetcher=fetch}={}){
 try{
  if(!attempt||!local(attempt.id)||!local(attempt.workspace_id)||!['open','completed'].includes(attempt.state)||!id(customerId,'cus_')||!id(subscriptionId,'sub_')||
   !verified||verified.taxEvidence?.grossMinor!==verified.amountPaidMinor||verified.taxEvidence?.taxMinor<=0||
   verified.taxEvidence?.region!=='KY'||verified.taxEvidence?.country!=='US'||verified.taxEvidence?.taxMode!==mode||
   env.LIVE_TAX_MODE!==mode||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||!/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')||
   !exactSubscription(subscription,attempt,customerId,subscriptionId)||subscription.latest_invoice!==verified.taxEvidence.invoiceId)return false;
  // Never override a different intentional pause or any scheduled resume.
  if(indefiniteKyRenewalHold(subscription))return true;
  if(subscription.pause_collection!==null||env.LIVE_KY_RENEWAL_HOLD_ENABLED!=='true'||typeof get!=='function'||typeof fetcher!=='function'||!id(env.STRIPE_LIVE_ACCOUNT_ID,'acct_'))return false;
  // The caller has already authenticated a signed event, exact account and
  // proven captured initial payment. Re-read the exact subscription before
  // the provider mutation; refuse conflicting state, never replace a pause.
  const before=await get('subscriptions/'+subscriptionId);
  if(!exactSubscription(before,attempt,customerId,subscriptionId)||before.latest_invoice!==verified.taxEvidence.invoiceId)return false;
  if(indefiniteKyRenewalHold(before))return true;
  if(before.pause_collection!==null)return false;
  try{
   const r=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscriptionId,{method:'POST',redirect:'manual',
    headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded',
     'Idempotency-Key':'businesscheck/ky-renewal-hold/'+subscriptionId},body:new URLSearchParams({'pause_collection[behavior]':'keep_as_draft'}).toString(),signal:AbortSignal.timeout(10000)});
   if(r.ok){
    const updated=await r.json();
    // A success response alone cannot establish the durable provider hold.
    if(!exactSubscription(updated,attempt,customerId,subscriptionId)||!indefiniteKyRenewalHold(updated))return false;
   }
  }catch{/* Unknown result: exact provider readback only; no repeat POST. */}
  const after=await get('subscriptions/'+subscriptionId);
  return exactSubscription(after,attempt,customerId,subscriptionId)&&after.latest_invoice===verified.taxEvidence.invoiceId&&indefiniteKyRenewalHold(after);
 }catch{return false;}
}
