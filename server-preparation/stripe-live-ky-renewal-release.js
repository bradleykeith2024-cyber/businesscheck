// Draft-only operator adapter, called by the independently gated operator API.
// Keep the indefinite subscription hold; never retry an ambiguous POST.
// Provider response does not grant entitlement: signed paid reconciliation owns that.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {inspectHeldKyRenewalForRelease} from './stripe-live-ky-renewal-guard.js';

const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const wallClock=()=>Math.floor(Date.now()/1000);
const deny=(reason='renewal_release_unavailable')=>({advanced:false,paymentConfirmed:false,reason});
const required=['CUSTOMER_AUTH_ENABLED','LIVE_KY_RENEWAL_EXECUTION_ENABLED','LIVE_KY_RENEWAL_REHEARSAL_ENABLED','LIVE_KY_RENEWAL_RELEASE_READY','LIVE_KY_RENEWAL_HOLD_ENABLED','LIVE_KY_INITIAL_HOLD_RECOVERY_READY','LIVE_KY_RELEASE_MONITOR_READY','LIVE_KY_TAX_REFUND_READY','LIVE_TAX_RECONCILIATION_ENABLED','LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED','LIVE_WEBHOOK_RECONCILIATION_ENABLED'];
function config(env,request){
 try{
  const operators=JSON.parse(env.LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS??'null');
  if(!required.every(k=>env[k]==='true')||request.method!=='POST'||new URL(request.url).origin!==PUBLIC_ORIGIN||request.headers.get('Origin')!==PUBLIC_ORIGIN||
   !env.DB||!Array.isArray(operators)||operators.length<1||operators.length>10||!operators.every(local)||new Set(operators).size!==operators.length||
   env.LIVE_TAX_MODE!=='stripe_automatic_exclusive'||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||!/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??''))return null;
  return operators;
 }catch{return null;}
}
const same=(a,b)=>a.attemptId===b.attemptId&&a.subscriptionId===b.subscriptionId&&a.invoiceId===b.invoiceId&&a.ownerAccountId===b.ownerAccountId&&a.workspaceId===b.workspaceId&&a.customerId===b.customerId&&
 a.periodStart===b.periodStart&&a.periodEnd===b.periodEnd&&a.baseMinor===b.baseMinor&&a.taxMinor===b.taxMinor&&a.grossMinor===b.grossMinor&&a.currency===b.currency;
const invoiceMatches=(x,p,status)=>x?.object==='invoice'&&x.id===p.invoiceId&&x.livemode===true&&x.status===status&&x.customer===p.customerId&&x.parent?.subscription_details?.subscription===p.subscriptionId&&
 x.currency==='usd'&&x.total===p.grossMinor&&x.total_excluding_tax===p.baseMinor&&x.auto_advance===false;
async function providerPost(env,p,action,params,fetcher){
 const response=await fetcher('https://api.stripe.com/v1/invoices/'+p.invoiceId+'/'+action,{method:'POST',redirect:'manual',
  headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive','Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':'businesscheck/ky-renewal/'+action+'/'+p.invoiceId},
  body:new URLSearchParams(params).toString(),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Provider outcome requires review');return response.json();
}
const sessionCheck=`EXISTS(SELECT 1 FROM account_sessions s WHERE s.token_hash=? AND s.account_id=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>?)
 AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=? AND r.kind='permanent' AND r.revoked_at IS NULL AND r.starts_at<=?)`;
async function claim(db,p,phase,actor,token,now){
 const audit='ky-renewal:'+phase+':'+p.invoiceId,st=phase==='finalize'?'finalizing':'charging',stmts=[];
 const sessionArgs=[token,actor,now,now,actor,now];
 if(phase==='finalize'){
  stmts.push(db.prepare(`INSERT INTO live_ky_renewal_releases(invoice_id,subscription_id,attempt_id,previous_end,period_end,base_minor,tax_minor,gross_minor,state,reserved_at,updated_at)
   SELECT ?,?,?,?,?,?,?,?,'reserved',?,? WHERE ${sessionCheck} ON CONFLICT DO NOTHING RETURNING invoice_id,state`).bind(p.invoiceId,p.subscriptionId,p.attemptId,p.periodStart,p.periodEnd,p.baseMinor,p.taxMinor,p.grossMinor,now,now,...sessionArgs));
  stmts.push(db.prepare(`UPDATE live_ky_renewal_releases SET state='finalizing',updated_at=? WHERE invoice_id=? AND state='reserved' AND changes()=1 AND ${sessionCheck} RETURNING invoice_id,state`).bind(now,p.invoiceId,...sessionArgs));
 }else{
  stmts.push(db.prepare(`UPDATE live_ky_renewal_releases SET state='charging',updated_at=? WHERE invoice_id=? AND state='finalized' AND subscription_id=? AND attempt_id=? AND previous_end=? AND period_end=?
   AND base_minor=? AND tax_minor=? AND gross_minor=? AND invoice_payment_id=? AND payment_id=? AND ${sessionCheck} RETURNING invoice_id,state`).bind(now,p.invoiceId,p.subscriptionId,p.attemptId,p.periodStart,p.periodEnd,p.baseMinor,p.taxMinor,p.grossMinor,p.invoicePaymentId,p.paymentId,...sessionArgs));
 }
 stmts.push(db.prepare(`INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code) SELECT ?,?,'reserve_ky_renewal','invoice',?,? WHERE changes()=1 RETURNING id,actor_id`).bind(audit,actor,p.invoiceId,phase));
 const rs=await db.batch(stmts),expected=phase==='finalize'?3:2;
 return Array.isArray(rs)&&rs.length===expected&&(phase!=='finalize'||confirmedBillingWrite(rs[0],{invoice_id:p.invoiceId,state:'reserved'}))&&
  confirmedBillingWrite(rs[expected-2],{invoice_id:p.invoiceId,state:st})&&confirmedBillingWrite(rs[expected-1],{id:audit,actor_id:actor});
}
async function record(db,p,from,state,now,proof){
 const r=state==='finalized'?await db.prepare(`UPDATE live_ky_renewal_releases SET state=?,updated_at=?,invoice_payment_id=?,payment_id=? WHERE invoice_id=? AND state=? RETURNING invoice_id,state`).bind(state,now,proof.invoicePaymentId,proof.paymentId,p.invoiceId,from).run():
  await db.prepare(`UPDATE live_ky_renewal_releases SET state=?,updated_at=? WHERE invoice_id=? AND state=? RETURNING invoice_id,state`).bind(state,now,p.invoiceId,from).run();
 return confirmedBillingWrite(r,{invoice_id:p.invoiceId,state});
}

// Explicitly separate finalization from payment. Do not accept this operation
// from a customer-facing route. The exact payment method comes from Stripe,
// never client input; the caller supplies only IDs and explicit confirmation.
export async function executeHeldKyRenewal({env,request,subscriptionId,invoiceId,phase,confirmation,clock=wallClock,fetcher=fetch}={}){
 let p,claimed=false,started,now,actor;
 const pending=async()=>{if(claimed)try{await record(env.DB,p,phase==='finalize'?'finalizing':'charging','uncertain',Math.max(now,clock()));}catch{}return deny('renewal_reconciliation_required');};
 try{
  const ops=config(env,request);started=clock();now=started;
  if(!ops||!Number.isSafeInteger(now)||now<0||!id(invoiceId,'in_')||!id(subscriptionId,'sub_')||!['finalize','charge'].includes(phase)||confirmation!==(phase==='finalize'?'FINALIZE HELD RENEWAL':'CHARGE HELD RENEWAL'))return deny();
  actor=await authenticatedAccount(env.DB,request,now);const token=await sessionHash(readSessionToken(request));
  if(!token||!ops.includes(actor))return deny();
  const prior=await env.DB.prepare('SELECT state FROM live_ky_renewal_releases WHERE invoice_id=? OR subscription_id=? AND previous_end>=? ORDER BY previous_end DESC LIMIT 1').bind(invoiceId,subscriptionId,now-7*86400).first();
  if(phase==='finalize'&&prior||phase==='charge'&&prior?.state!=='finalized')return deny('renewal_reconciliation_required');
  p=await inspectHeldKyRenewalForRelease({env,request,subscriptionId,invoiceId,phase:phase==='finalize'?'draft':'open',now,fetcher});
  now=clock();
  if(!p.candidateReady||p.paymentAllowed!==false||p.ownerAccountId===actor||p.subscriptionId!==subscriptionId||p.invoiceId!==invoiceId||!local(p.attemptId)||
   !Number.isSafeInteger(now)||now<started||now-started>60||await authenticatedAccount(env.DB,request,now)!==actor||!config(env,request)?.includes(actor)||
   (phase==='charge'&&(!p.invoicePaymentVerified||!id(p.paymentMethodId,'pm_')||!id(p.invoicePaymentId,'inpay_')||!id(p.paymentId,'pi_'))))return deny();
  if(!await claim(env.DB,p,phase,actor,token,now))return deny('renewal_reconciliation_required');
  claimed=true;
  // Do not issue a provider write if the action has become stale or the
  // operator lost access immediately after the irreversible local reservation.
  now=clock();if(!Number.isSafeInteger(now)||now<started||now-started>60||await authenticatedAccount(env.DB,request,now)!==actor||!config(env,request)?.includes(actor))return pending();
  // A reservation prevents duplicate app submissions, not independent changes
  // at Stripe or new local eligibility restrictions. Re-read both sources
  // after claiming and refuse any changed binding, amount or payment method.
  const rechecked=await inspectHeldKyRenewalForRelease({env,request,subscriptionId,invoiceId,phase:phase==='finalize'?'draft':'open',now,fetcher});
  if(!rechecked.candidateReady||rechecked.paymentAllowed!==false||!same(p,rechecked)||
   (phase==='charge'&&(!rechecked.invoicePaymentVerified||rechecked.invoicePaymentId!==p.invoicePaymentId||rechecked.paymentId!==p.paymentId||rechecked.paymentMethodId!==p.paymentMethodId)))return pending();
  now=clock();
  if(!Number.isSafeInteger(now)||now<started||now-started>60||await authenticatedAccount(env.DB,request,now)!==actor||!config(env,request)?.includes(actor))return pending();
  if(phase==='finalize'){
   const result=await providerPost(env,p,'finalize',{auto_advance:'false'},fetcher);
   if(!invoiceMatches(result,p,'open')||result.amount_paid!==0||result.amount_remaining!==p.grossMinor)return pending();
   const fresh=await inspectHeldKyRenewalForRelease({env,request,subscriptionId,invoiceId,phase:'open',now:clock(),fetcher});
   if(!fresh.candidateReady||!fresh.invoicePaymentVerified||!same(p,fresh)||!id(fresh.paymentId,'pi_')||!id(fresh.invoicePaymentId,'inpay_'))return pending();
   if(!await record(env.DB,p,'finalizing','finalized',Math.max(now,clock()),fresh))return pending();
   return {advanced:true,paymentConfirmed:false,reason:'finalized_held_invoice'};
  }
  const result=await providerPost(env,p,'pay',{payment_method:p.paymentMethodId,off_session:'true',forgive:'false',paid_out_of_band:'false'},fetcher);
  if(!invoiceMatches(result,p,'paid')||result.amount_paid!==p.grossMinor||result.amount_remaining!==0)return pending();
  if(!await record(env.DB,p,'charging','submitted',Math.max(now,clock())))return pending();
  return {advanced:true,paymentConfirmed:false,reason:'submitted_awaiting_signed_reconciliation'};
 }catch{return pending();}
}
