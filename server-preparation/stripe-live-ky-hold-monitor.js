// Read-only hold monitor for rehearsal and protected commercial operations. Only durable attributed attempts and
// exact provider resources are inspected. No scheduler, recovery write,
// provider mutation, entitlement change, or payment permission is provided.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {indefiniteKyRenewalHold} from './stripe-live-ky-renewal-hold.js';
const mode='stripe_automatic_exclusive';
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const stop=()=>({monitorComplete:false,paymentAllowed:false,reason:'hold_monitor_unavailable'});
const exact=(x,t,v)=>x?.object===t&&x.id===v&&x.livemode===true;
const meta=(x,r)=>x?.metadata?.checkout_id===r.id&&x.metadata.workspace_id===r.workspace_id&&x.metadata.purpose==='subscription'&&x.metadata.tax_mode===mode;

// Independent scheduler reader. No webhook, write-capable key or operator
// session is reused; caller is the separately authorized scan-only route.
async function scheduledConfig(request,env){
 if(env.LIVE_KY_SCHEDULED_SCAN_ENABLED!=='true'||env.LIVE_KY_SCHEDULED_HOLD_READ_ENABLED!=='true'||
 new URL(request.url).origin!==PUBLIC_ORIGIN||!env.DB||
 !/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_MONITOR_READ_KEY??'')||
 env.STRIPE_LIVE_MONITOR_READ_KEY===env.STRIPE_LIVE_RESTRICTED_KEY||!id(env.STRIPE_LIVE_ACCOUNT_ID,'acct_'))return null;
 const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
 if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return null;
 return {db:env.DB,secret:env.STRIPE_LIVE_MONITOR_READ_KEY,accountId:env.STRIPE_LIVE_ACCOUNT_ID};
}

// One bounded page, never treats a partial scan or an ambiguous Checkout as
// safe. A future privileged scheduler must cover all pages and alert/recover.
export async function inspectKyRenewalHolds({env,request,cursor='',limit=20,operation='rehearsal',fetcher=fetch}={}){
 try{
  const enabled=operation==='rehearsal'?env.LIVE_KY_HOLD_MONITOR_REHEARSAL_ENABLED==='true'&&env.LIVE_CHECKOUT_ENABLED==='false'&&env.PUBLIC_REGISTRATION_ENABLED==='false':
   operation==='scheduled'?env.LIVE_KY_SCHEDULED_SCAN_ENABLED==='true'&&env.LIVE_KY_SCHEDULED_HOLD_READ_ENABLED==='true'&&limit<=10:
   operation==='operator'&&env.LIVE_KY_OPERATOR_API_ENABLED==='true'&&env.LIVE_KY_RELEASE_MONITOR_ENABLED==='true'&&env.LIVE_KY_HOLD_MONITOR_ENABLED==='true'&&limit<=10;
  if(!enabled||
   env.LIVE_TAX_MODE!==mode||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||(cursor!==''&&!local(cursor))||!Number.isSafeInteger(limit)||limit<1||limit>50)return stop();
  const cfg=await (operation==='scheduled'?scheduledConfig(request,env):liveWebhookConfig(request,env));if(!cfg||await taxSandboxSchema(cfg.db)!=='installed')return stop();
  const q=await cfg.db.prepare(`SELECT a.id,a.workspace_id,a.state,a.provider_session_id,k.customer_id,k.provider_account_id,i.subscription_id
   FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
   LEFT JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id
   LEFT JOIN initial_subscription_activations i ON i.attempt_id=a.id
   WHERE m.environment='live' AND m.mode=? AND a.id>? AND a.state IN ('creating','open','uncertain','completed')
   ORDER BY a.id LIMIT ?`).bind(mode,cursor,limit+1).all();
  if(q?.success!==true||!Array.isArray(q.results)||q.results.length>limit+1)return stop();
  if(q.results.some((r,i)=>!local(r.id)||r.id<=(i?q.results[i-1].id:cursor)))return stop();
  const rows=q.results.slice(0,limit),issues=[];
  // Empty scheduled coverage is not proof of working Stripe authorization.
  // Verify the scoped account read even before the first customer exists.
  const get=operation==='scheduled'||rows.length?await liveStripeReader({...cfg,fetcher}):null;
  if(!rows.length)return {monitorComplete:true,hasMore:false,nextCursor:null,checked:0,issues,paymentAllowed:false};
  const report=(r,reason)=>issues.push({attemptId:r.id,reason});
  for(const r of rows){
   try{
    if(!local(r.id)||!local(r.workspace_id)||r.provider_account_id!==cfg.accountId||!id(r.customer_id,'cus_')){report(r,'missing_admission');continue;}
    if(!id(r.provider_session_id,'cs_live_')||['creating','uncertain'].includes(r.state)){report(r,'checkout_recovery_required');continue;}
    const s=await get('checkout/sessions/'+r.provider_session_id);
    if(!exact(s,'checkout.session',r.provider_session_id)||!meta(s,r)||s.client_reference_id!==r.id||s.customer!==r.customer_id||s.mode!=='subscription'||s.automatic_tax?.enabled!==true){report(r,'checkout_identity_review');continue;}
    if(r.state==='open'&&s.status==='open'&&s.payment_status==='unpaid'&&s.subscription===null)continue;
    if(r.state==='open'&&s.status==='expired'&&s.payment_status==='unpaid'&&s.subscription===null){report(r,'expiry_reconciliation_required');continue;}
    if(s.status!=='complete'||s.payment_status!=='paid'||!id(s.subscription,'sub_')||!id(s.invoice,'in_')||
     (r.state==='completed'&&r.subscription_id!==s.subscription)){report(r,'payment_reconciliation_required');continue;}
    const sub=await get('subscriptions/'+s.subscription);
    if(!exact(sub,'subscription',s.subscription)||!meta(sub,r)||sub.customer!==r.customer_id||sub.collection_method!=='charge_automatically'){report(r,'subscription_identity_review');continue;}
    if(sub.status==='canceled'&&Number.isSafeInteger(sub.ended_at)){
     if(r.state==='open')report(r,'paid_checkout_reconciliation_required');
     continue;
    }
    if(['active','past_due','unpaid','trialing','incomplete','paused'].includes(sub.status)){
     if(!indefiniteKyRenewalHold(sub)){report(r,'renewal_hold_missing');continue;}
     if(r.state==='open')report(r,'paid_checkout_reconciliation_required');
     continue;
    }
    report(r,'subscription_status_review');
   }catch{report(r,'provider_read_unverified');}
  }
  const hasMore=q.results.length>limit;
  return {monitorComplete:!hasMore,hasMore,nextCursor:hasMore?rows.at(-1).id:null,checked:rows.length,issues,paymentAllowed:false};
 }catch{return stop();}
}
