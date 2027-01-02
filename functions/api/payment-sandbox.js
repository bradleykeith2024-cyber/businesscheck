import {createTaxSandboxCheckout,controlledTaxPair} from '../../server-preparation/stripe-tax-sandbox-checkout.js';
import {sandboxTaxAmbiguityTest,sandboxTaxAmbiguityTestRequested} from '../../server-preparation/stripe-tax-sandbox-ambiguity-test.js';
import {taxModeRequested,taxSandboxRouteConfig,taxSandboxSchema} from '../../server-preparation/stripe-tax-sandbox-routing.js';
import {sandboxPaymentConfig} from '../../server-preparation/sandbox-access.js';
import {restrictionStatus} from '../../server-preparation/restrictions.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {newCheckoutPlans} from '../../server-preparation/checkout-gate.js';
import {isLaunchSubscriptionPrice} from '../../server-preparation/launch-catalog.js';
import {reserveCheckout,recordCheckoutCreation} from '../../server-preparation/checkout-attempts.js';
import {reserveTip,recordTipCreation} from '../../server-preparation/voluntary-tips.js';
import {createStripeSandbox,stripeSandboxPrices} from '../../server-preparation/stripe-sandbox.js';
import {createStripeTipCheckout} from '../../server-preparation/stripe-tips.js';
import {createStripeBillingPortal} from '../../server-preparation/stripe-billing-portal.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
// Customer-facing payment, refund and fraud paths retain the strict payment flag.
export const sandboxConfig=sandboxPaymentConfig;
async function smallJson(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,body='';
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();throw Error('Body too large');}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();return JSON.parse(body);}finally{reader.releaseLock();}
}
export async function onRequestPost({request,env}){
 const cfg=await sandboxConfig(request,env);
 if(!cfg)return reply({error:'Sandbox billing unavailable.'},503);
 if(request.headers.get('Origin')!==cfg.origin)return reply({error:'Origin denied.'},403);
 try{
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(cfg.db,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  let body;try{body=await smallJson(request);}catch{return reply({error:'Invalid request.'},400);}
  if(!body||typeof body!=='object'||Array.isArray(body)||!valid(body.workspace)||!['subscription','tip','portal'].includes(body.action))return reply({error:'Invalid request.'},400);
  const workspace=body.workspace;
  const schema=await taxSandboxSchema(cfg.db);
  if(taxModeRequested(env)||schema!=='absent'||sandboxTaxAmbiguityTestRequested(env)){
   const tc=taxSandboxRouteConfig(env);
   if(schema!=='installed'||!tc||!tc.checkoutEnabled||!controlledTaxPair(tc.pairs,account,workspace)||body.action!=='subscription')return reply({error:'Controlled tax checkout unavailable.'},409);
   const ambiguityTest=sandboxTaxAmbiguityTest({env,origin:cfg.origin,account,workspace,pairs:tc.pairs,expectedAccountId:tc.expectedAccountId,secret:cfg.secret,plan:body.plan});
   if(ambiguityTest===null)return reply({error:'Controlled tax checkout unavailable.'},409);
   const result=await createTaxSandboxCheckout({...cfg,...tc,enabled:true,account,workspace,plan:body.plan,now,ambiguityTest});
   if(result.created)return reply({testMode:true,url:result.url});
   return reply({error:result.reason==='reservation_unavailable'?'Checkout unavailable or already pending.':'Tax checkout requires reconciliation.'},result.reason==='reservation_unavailable'?409:503);
  }
  if(body.action==='portal'){
   const result=await createStripeBillingPortal({db:cfg.db,account,workspace,now,secret:cfg.secret,configurationId:env.STRIPE_TEST_PORTAL_CONFIGURATION,origin:cfg.origin,enabled:true});
   return result.allowed?reply({testMode:true,url:result.url}):reply({error:'Billing portal unavailable.'},404);
  }
  let reservation,record,create;
  if(body.action==='subscription'){
   let policy;try{policy=JSON.parse(env.PAYMENT_SANDBOX_POLICY||'null');}catch{return reply({error:'Checkout unavailable.'},503);}
   if(!stripeSandboxPrices(policy))return reply({error:'Checkout unavailable.'},503);
   reservation=await reserveCheckout(cfg.db,{account,workspace,plan:body.plan,policy,now});
   if(!reservation.allowed)return reply({error:'Checkout unavailable or already pending.'},409);
   record=(state,sessionId=null)=>recordCheckoutCreation(cfg.db,{id:reservation.attemptId,state,sessionId,now:Math.floor(Date.now()/1000)});
   try{
    create=await createStripeSandbox({secret:cfg.secret,origin:cfg.origin,enabled:true}).prepareSubscriptionCheckout({reservation,workspace});
   }catch{
    // Preflight only performs reads. Release this newly reserved attempt
    // only after durably recording the failure; this path never creates a
    // Stripe Checkout session. Existing uncertain attempts remain blocked.
    try{if(await record('failed'))return reply({error:'Test checkout configuration unavailable.'},503);}catch{}
    return reply({error:'Checkout requires reconciliation.'},503);
   }
  }else{
   reservation=await reserveTip(cfg.db,{account,workspace,amountMinor:body.amountMinor,consent:body.consent,enabled:env.PAYMENT_SANDBOX_TIPS==='true',now});
   if(!reservation.allowed)return reply({error:'Tip checkout unavailable or already pending.'},409);
   record=(state,sessionId=null)=>recordTipCreation(cfg.db,{attemptId:reservation.attemptId,state,sessionId,now:Math.floor(Date.now()/1000)});
   create=()=>createStripeTipCheckout({reservation,workspace,secret:cfg.secret,origin:cfg.origin,enabled:true});
  }
  try{
   const result=await create();
   if(!await record('open',result.sessionId))throw Error('Checkout reservation changed');
   return reply({testMode:true,url:result.url});
  }catch{
   // An external request may have succeeded despite a timeout. Do not release
   // the reservation or create another session until reconciliation.
   try{await record('uncertain');}catch{}
   return reply({error:'Checkout requires reconciliation.'},503);
  }
 }catch{return reply({error:'Sandbox billing unavailable.'},503);}
}

export async function onRequestGet({request,env}){
 const cfg=await sandboxConfig(request,env);
 if(!cfg)return reply({error:'Sandbox billing unavailable.'},503);
 try{
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(cfg.db,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  const [workspaces,restrictions]=await Promise.all([
   cfg.db.prepare("SELECT w.id,w.name,b.plan_key,b.status,b.provider_customer_id,b.provider_subscription_id,NOT EXISTS(SELECT 1 FROM checkout_attempts a WHERE a.workspace_id=w.id AND a.state IN ('creating','open','uncertain')) AS checkout_clear FROM memberships m JOIN workspaces w ON w.id=m.workspace_id LEFT JOIN billing_accounts b ON b.workspace_id=w.id WHERE m.account_id=? AND m.role='owner' ORDER BY w.name,w.id").bind(account).all(),
   cfg.db.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(account).all()
  ]);
  if(!workspaces.success||!restrictions.success||!Array.isArray(workspaces.results)||!Array.isArray(restrictions.results))throw Error('Lookup failed');
  const restriction=restrictionStatus(restrictions.results,now);
  if(restriction.blocked)return reply({error:'Unauthorized.'},401);
  let policy=null;try{policy=JSON.parse(env.PAYMENT_SANDBOX_POLICY||'null');}catch{}
  const schema=await taxSandboxSchema(cfg.db),ambiguityRequested=sandboxTaxAmbiguityTestRequested(env),experiment=taxModeRequested(env)||schema!=='absent'||ambiguityRequested;
  const tc=experiment?taxSandboxRouteConfig(env):null;
  const taxReady=schema==='installed'&&tc?.checkoutEnabled===true;
  if(experiment)policy=taxReady?tc.policy:null;
  const plans=(stripeSandboxPrices(policy)??[]).filter(p=>newCheckoutPlans.includes(p.plan)&&isLaunchSubscriptionPrice(p.plan,p.amountMinor)&&(!ambiguityRequested||p.plan==='business')).map(({plan,amountMinor})=>({plan,amountMinor}));
  return reply({testMode:true,...(experiment?{taxExclusive:true}:{}),plans,workspaces:workspaces.results.map(w=>({id:w.id,name:w.name,plan:w.plan_key??'free',checkoutAvailable:(!experiment||taxReady&&controlledTaxPair(tc.pairs,account,w.id)&&(!ambiguityRequested||sandboxTaxAmbiguityTest({env,origin:cfg.origin,account,workspace:w.id,pairs:tc.pairs,expectedAccountId:tc.expectedAccountId,secret:cfg.secret,plan:'business'})===true))&&!restriction.paidBlocked&&w.provider_subscription_id==null&&(w.status==null||w.status==='free')&&(w.plan_key==null||w.plan_key==='free')&&w.checkout_clear===1&&plans.length>0,portalAvailable:!experiment&&typeof w.provider_customer_id==='string'&&w.provider_customer_id.startsWith('cus_')&&typeof env.STRIPE_TEST_PORTAL_CONFIGURATION==='string',tipsAvailable:!experiment&&env.PAYMENT_SANDBOX_TIPS==='true'}))});
 }catch{return reply({error:'Sandbox billing unavailable.'},503);}
}
