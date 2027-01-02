// REHEARSAL ONLY. Separately approved exact staging fixture; no live or
// general-purpose orphan-session recovery. No provider write is possible.
import {sandboxAdminAllowed,sandboxMarkerVerified} from './sandbox-access.js';
import {authenticatedAccount,readSessionToken,sessionHash} from './sessions.js';
import {taxMode,checkedTaxSandboxPolicy,stripeId,taxSandboxReader} from './stripe-tax-sandbox-checkout.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
const canonical='https://businesscheck-staging.pages.dev';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const parse=v=>{try{return JSON.parse(v);}catch{return null;}};
const denied=()=>({recovered:false});
async function recoverySchemaVerified(db){
 const s=await db.prepare(`SELECT
 (SELECT count(*) FROM sqlite_master WHERE type='table' AND name='sandbox_tax_ambiguity_recoveries') AS tables,
 (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('sandbox_tax_ambiguity_recovery_guard','sandbox_tax_ambiguity_recovery_apply','sandbox_tax_ambiguity_recovery_immutable','sandbox_tax_ambiguity_recovery_no_delete')) AS guards`).bind().first();
 return s?.tables===1&&s?.guards===4&&await taxSandboxSchema(db)==='installed';
}
function config({env,origin,actor,attemptId,now}){
 if(origin!==canonical||env.PAYMENT_SANDBOX_ORIGIN!==canonical||env.CUSTOMER_AUTH_ENABLED!=='true'||
 env.PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_ENABLED!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='false'||
 env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED!=='false'||
 env.PAYMENT_SANDBOX_TAX_MODE!==taxMode||env.PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED!=='true'||
 env.PUBLIC_REGISTRATION_ENABLED==='true'||env.LIVE_CHECKOUT_ENABLED==='true'||env.PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_ENABLED==='true'||
 env.PAYMENT_SANDBOX_INSPECTION_ENABLED!=='true'||env.PAYMENT_SANDBOX_RECOVERY_ENABLED!=='true'||
 !sandboxAdminAllowed(env,actor,{requireAdminEnabled:true})||!/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET??'')||
 !local(attemptId)||!time(now))return null;
 const x=parse(env.PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE);
 const seal=parse(env.PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE);
 const pairs=parse(env.PAYMENT_SANDBOX_TAX_TEST_PAIRS);
 const prices=checkedTaxSandboxPolicy(parse(env.PAYMENT_SANDBOX_TAX_POLICY));
 if(!exact(x,['account','workspace','actor','attemptId','sessionId','expectedAccountId','notAfter'])||
 !local(x.account)||!local(x.workspace)||x.account===actor||x.actor!==actor||x.attemptId!==attemptId||
 !stripeId(x.sessionId,'cs_test_')||!stripeId(x.expectedAccountId,'acct_')||x.expectedAccountId!==env.STRIPE_TEST_EXPECTED_ACCOUNT_ID||
 !time(x.notAfter)||x.notAfter<now||x.notAfter>now+900||
 !exact(seal,['account','workspace','expectedAccountId'])||seal.account!==x.account||seal.workspace!==x.workspace||seal.expectedAccountId!==x.expectedAccountId||
 !Array.isArray(pairs)||pairs.length!==1||!exact(pairs[0],['account','workspace'])||pairs[0].account!==x.account||pairs[0].workspace!==x.workspace||
 !prices)return null;
 const price=prices.find(p=>p.plan==='business');
 return price?.amountMinor===1900?{...x,priceId:price.providerPriceId}:null;
}
function validExpired(s,a,x,now){
 return s?.object==='checkout.session'&&s.id===x.sessionId&&s.livemode===false&&s.mode==='subscription'&&
 s.status==='expired'&&s.payment_status==='unpaid'&&s.subscription===null&&s.payment_intent===null&&s.invoice===null&&s.customer===null&&
 s.after_expiration===null&&s.recovered_from===null&&s.payment_link===null&&s.automatic_tax?.enabled===true&&
 s.client_reference_id===a.id&&s.metadata?.checkout_id===a.id&&s.metadata.workspace_id===a.workspace_id&&s.metadata.purpose==='subscription'&&s.metadata.tax_mode===taxMode&&
 s.currency==='usd'&&s.amount_subtotal===a.amount_minor&&s.amount_total===a.amount_minor&&
 time(s.created)&&s.created>=a.created_at&&s.created<=a.created_at+120&&time(s.expires_at)&&s.expires_at>=s.created&&s.expires_at<=now;
}
function validLineItems(list,a,x){
 const item=list?.data?.[0],price=item?.price;
 return list?.object==='list'&&list.has_more===false&&list.url==='/v1/checkout/sessions/'+x.sessionId+'/line_items'&&
 Array.isArray(list.data)&&list.data.length===1&&item?.object==='item'&&stripeId(item.id,'li_')&&item.quantity===1&&
 item.currency==='usd'&&item.amount_subtotal===a.amount_minor&&item.amount_total===a.amount_minor&&item.amount_discount===0&&item.amount_tax===0&&
 price?.object==='price'&&price.id===a.provider_price_id&&price.livemode===false&&price.unit_amount===a.amount_minor&&price.currency==='usd'&&
 price.type==='recurring'&&price.tax_behavior==='exclusive'&&price.billing_scheme==='per_unit'&&price.transform_quantity==null&&
 price.recurring?.interval==='month'&&price.recurring.interval_count===1&&price.recurring.usage_type==='licensed'&&price.recurring.trial_period_days==null;
}
// Called only after the operator's request has passed the ordinary staging
// admin route. Re-authenticate and bind the active session at the actual write.
export async function recoverAmbiguousTaxSandboxCheckout({env,request,actor,attemptId,now,fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}){
 try{
  const origin=new URL(request.url).origin,db=env.DB;
  if(request.headers.get('Origin')!==origin)return denied();
  const x=config({env,origin,actor,attemptId,now});
  if(!x||await authenticatedAccount(db,request,now)!==actor||!await sandboxMarkerVerified(db,origin)||!await recoverySchemaVerified(db))return denied();
  const a=await db.prepare(`SELECT a.*,m.environment,m.mode FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
    WHERE a.id=?`).bind(attemptId).first();
  if(!a||a.workspace_id!==x.workspace||a.account_id!==x.account||a.provider_price_id!==x.priceId||a.amount_minor!==1900||a.plan_key!=='business'||a.environment!=='sandbox'||a.mode!==taxMode)return denied();
  const prior=await db.prepare('SELECT * FROM sandbox_tax_ambiguity_recoveries WHERE attempt_id=?').bind(attemptId).first();
  if(prior)return prior.workspace_id===x.workspace&&prior.account_id===x.account&&prior.actor_id===actor&&prior.provider_account_id===x.expectedAccountId&&
   prior.session_id===x.sessionId&&prior.provider_price_id===x.priceId&&prior.amount_minor===1900&&a.state==='expired'&&a.provider_session_id===x.sessionId&&
   a.created_at===prior.attempt_created_at&&a.updated_at===prior.observed_at
   ?{recovered:true,replayed:true}:denied();
  if(a.state!=='uncertain'||a.provider_session_id!==null||!time(a.created_at)||!time(a.updated_at)||a.updated_at<a.created_at||a.updated_at>now)return denied();
  // A fresh isolated fixture must have no earlier checkout, payment, tip or
  // provider customer/subscription. Re-check inside the trigger at commit.
  const fresh=await db.prepare(`SELECT 1 AS ok WHERE EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')
    AND NOT EXISTS(SELECT 1 FROM checkout_attempts WHERE workspace_id=? AND id<>?)
    AND NOT EXISTS(SELECT 1 FROM checkout_attempts WHERE provider_session_id=?)
    AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations WHERE attempt_id=?)
    AND NOT EXISTS(SELECT 1 FROM payment_ledger WHERE workspace_id=?)
    AND NOT EXISTS(SELECT 1 FROM tip_attempts WHERE workspace_id=?)
    AND NOT EXISTS(SELECT 1 FROM billing_accounts WHERE workspace_id=? AND (plan_key<>'free' OR status<>'free' OR provider_customer_id IS NOT NULL OR provider_subscription_id IS NOT NULL OR period_end IS NOT NULL))`).bind(x.workspace,x.account,x.workspace,attemptId,x.sessionId,attemptId,x.workspace,x.workspace,x.workspace).first();
  if(fresh?.ok!==1)return denied();
  const get=await taxSandboxReader({secret:env.STRIPE_TEST_SECRET,expectedAccountId:x.expectedAccountId,checkoutLineItemsReads:true,fetcher});
  const s=await get('checkout/sessions/'+x.sessionId);
  if(!validExpired(s,a,x,now))return denied();
  const items=await get('checkout/sessions/'+x.sessionId+'/line_items?limit=2');
  if(!validLineItems(items,a,x))return denied();
  const checkedAt=clock(),hash=await sessionHash(readSessionToken(request));
  if(!time(checkedAt)||checkedAt<now||checkedAt-now>60||checkedAt>x.notAfter||!hash||await authenticatedAccount(db,request,checkedAt)!==actor)return denied();
  // Single atomic insert: the trigger records terminal expired state + audit,
  // all-or-nothing. A just-revoked session cannot produce a row, even if an
  // earlier auth check succeeded. Do not write a token or hash to evidence.
  const write=await db.prepare(`INSERT INTO sandbox_tax_ambiguity_recoveries(attempt_id,workspace_id,account_id,actor_id,provider_account_id,session_id,provider_price_id,amount_minor,attempt_created_at,expected_updated_at,provider_created_at,expires_at,observed_at)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM account_sessions q WHERE q.token_hash=? AND q.account_id=? AND q.revoked_at IS NULL AND q.created_at<=? AND q.expires_at>?
   AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=q.account_id AND r.kind='permanent' AND r.revoked_at IS NULL AND r.starts_at<=?))
   RETURNING attempt_id,workspace_id,actor_id,session_id`).bind(attemptId,x.workspace,x.account,actor,x.expectedAccountId,x.sessionId,x.priceId,a.amount_minor,a.created_at,a.updated_at,s.created,s.expires_at,checkedAt,hash,actor,checkedAt,checkedAt,checkedAt).run();
  return confirmedBillingWrite(write,{attempt_id:attemptId,workspace_id:x.workspace,actor_id:actor,session_id:x.sessionId})?{recovered:true,replayed:false}:denied();
 }catch{return denied();}
}
