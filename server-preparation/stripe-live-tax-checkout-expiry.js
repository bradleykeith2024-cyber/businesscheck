// Draft-only, read-only provider verification of an expired live tax Checkout.
// No charge, refund, tax calculation, entitlement, or provider write occurs.
// Keep asynchronous failures held until a separate terminal payment proof exists.
import {verifyStripeLiveEvent} from './stripe-webhook-signature.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';

const mode='stripe_automatic_exclusive';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const provider=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const stop=reason=>({applied:false,reason});
const blocked=()=>stop('reconciliation_required');

async function attemptBySession(db,id){
 return db.prepare(`SELECT a.*,m.environment,m.mode FROM checkout_attempts a
 JOIN checkout_tax_modes m ON m.attempt_id=a.id WHERE a.provider_session_id=?
 AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations i WHERE i.attempt_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM subscription_tax_payments t WHERE t.attempt_id=a.id)`).bind(id).first();
}
function validAttempt(a,id){
 return a?.environment==='live'&&a.mode===mode&&a.provider_session_id===id&&
  local(a.id)&&local(a.workspace_id)&&local(a.account_id)&&provider(a.provider_price_id,'price_')&&
  isLaunchSubscriptionPrice(a.plan_key,a.amount_minor)&&time(a.created_at)&&time(a.updated_at)&&
  a.updated_at>=a.created_at&&['open','expired'].includes(a.state);
}
function terminal(s,a,id,event,now){
 if(s?.object!=='checkout.session'||s.id!==id||s.livemode!==true||s.mode!=='subscription'||
  s.status!=='expired'||s.payment_status!=='unpaid'||s.currency!=='usd'||s.subscription!==null||
  s.payment_intent!==null||s.invoice!==null||s.client_reference_id!==a.id||
  s.metadata?.checkout_id!==a.id||s.metadata.workspace_id!==a.workspace_id||
  s.metadata.purpose!=='subscription'||s.metadata.tax_mode!==mode||s.automatic_tax?.enabled!==true||
  s.amount_subtotal!==a.amount_minor||!time(s.expires_at)||s.expires_at<a.created_at||
  s.expires_at>event.created||event.created>now)return false;
 // Expiry can occur prior to address collection; a complete tax calculation
 // is not required to prove no payment. When present, totals must agree.
 if(s.amount_total!==null&&(!time(s.amount_total)||s.amount_total<s.amount_subtotal))return false;
 const d=s.total_details;
 if(d!=null&&(!time(d.amount_tax)||d.amount_discount!==0||d.amount_shipping!==0||
   s.amount_total===null||s.amount_total!==s.amount_subtotal+d.amount_tax))return false;
 return true;
}
function sameAttempt(a,b){
 return validAttempt(b,a.provider_session_id)&&['id','workspace_id','account_id','plan_key','provider_price_id','amount_minor','created_at'].every(k=>a[k]===b[k]);
}
export async function reconcileLiveTaxCheckoutExpiry({env,request,rawBody,signature,now,fetcher=fetch}={}){
 try{
  const event=await verifyStripeLiveEvent({rawBody,signature,secret:env.STRIPE_LIVE_WEBHOOK_SECRET,now});
  if(!event)return stop('invalid_signature');
  if(event.type!=='checkout.session.expired'||!time(now)||!time(event.created)||event.created>now)return stop('unsupported_event');
  if(request.method!=='POST'||env.LIVE_TAX_MODE!==mode||env.LIVE_TAX_RECONCILIATION_ENABLED!=='true'||
    env.LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED!=='true')return stop('live_tax_reconciliation_disabled');
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg||await taxSandboxSchema(cfg.db)!=='installed')return stop('live_tax_reconciliation_disabled');
  const {db}=cfg,id=event.data.object.id;
  if(!provider(id,'cs_live_')||!provider(event.id,'evt_'))return blocked();
  const prior=await db.prepare('SELECT provider_event_id FROM billing_events WHERE provider_event_id=?').bind(event.id).first();
  if(prior)return blocked();
  const a=await attemptBySession(db,id);
  if(!validAttempt(a,id)||a.updated_at>now)return blocked();
  const get=await liveStripeReader({...cfg,fetcher});
  const s=await get('checkout/sessions/'+id);
  if(!terminal(s,a,id,event,now))return blocked();
  if(a.state==='expired')return stop('already_applied');
  // One atomic compare-and-set rechecks immutable reservation, mode, absence
  // of a paid activation, and the production marker after provider reads.
  // Never release uncertain/creating attempts or any completed activation.
  try{
   const write=await db.prepare(`UPDATE checkout_attempts SET state='expired',updated_at=?
    WHERE id=? AND workspace_id=? AND account_id=? AND provider_session_id=? AND plan_key=? AND provider_price_id=?
    AND amount_minor=? AND created_at=? AND updated_at=? AND state='open'
    AND EXISTS(SELECT 1 FROM checkout_tax_modes WHERE attempt_id=checkout_attempts.id AND mode=? AND environment='live')
    AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
    AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations WHERE attempt_id=checkout_attempts.id)
    AND NOT EXISTS(SELECT 1 FROM subscription_tax_payments WHERE attempt_id=checkout_attempts.id)
    AND NOT EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=?)
    RETURNING id,state`).bind(now,a.id,a.workspace_id,a.account_id,id,a.plan_key,a.provider_price_id,a.amount_minor,a.created_at,a.updated_at,mode,event.id).run();
   if(confirmedBillingWrite(write,{id:a.id,state:'expired'}))return {applied:true};
  }catch{/* Ambiguous write: read back once, never retry a write. */}
  const after=await attemptBySession(db,id);
  return sameAttempt(a,after)&&after.state==='expired'&&after.updated_at===now?stop('already_applied'):blocked();
 }catch{return blocked();}
}
