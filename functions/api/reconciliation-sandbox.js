import {sandboxRequestOrigin,sandboxMarkerVerified,sandboxAdminAllowed} from '../../server-preparation/sandbox-access.js';
import {recoverAmbiguousTaxSandboxCheckout} from '../../server-preparation/stripe-tax-sandbox-ambiguity-recovery.js';
import {recoverExpiredCheckout} from '../../server-preparation/checkout-expiry-recovery.js';
import {inspectCheckout} from '../../server-preparation/stripe-checkout-inspection.js';
import {inspectRenewalClock} from '../../server-preparation/stripe-renewal-inspection.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
// Read-only queue, available to an authorized staging administrator even when
// checkout creation is disabled. No provider requests or billing mutations.
export async function onRequestGet({request,env}){
 const origin=sandboxRequestOrigin(request,env);
 if(!origin||env.PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED!=='true')return reply({error:'Reconciliation unavailable.'},503);
 try{
  if(!await sandboxMarkerVerified(env.DB,origin))return reply({error:'Reconciliation unavailable.'},503);
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  if(!sandboxAdminAllowed(env,account))return reply({error:'Forbidden.'},403);
  const paramsIn=new URL(request.url).searchParams;
  if(paramsIn.has('attempt')||paramsIn.has('kind')){
   if(env.PAYMENT_SANDBOX_INSPECTION_ENABLED!=='true'||typeof env.STRIPE_TEST_SECRET!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET))return reply({error:'Provider inspection unavailable.'},503);
   const kind=paramsIn.get('kind'),attemptId=paramsIn.get('attempt');
   if(!['subscription','tip','renewal'].includes(kind)||!valid(attemptId))return reply({error:'Invalid attempt.'},400);
   const inspection=kind==='renewal'?await inspectRenewalClock({db:env.DB,attemptId,secret:env.STRIPE_TEST_SECRET,now}):await inspectCheckout({db:env.DB,kind,attemptId,secret:env.STRIPE_TEST_SECRET,now});
   return inspection?reply({testMode:true,inspection}):reply({error:'Attempt not found.'},404);
  }
  const workspace=paramsIn.get('workspace');
  if(workspace!==null&&!valid(workspace))return reply({error:'Invalid workspace reference.'},400);
  const filter=workspace===null?'':' AND workspace_id=?',params=workspace===null?[]:[workspace];
  const queries=[
   ["subscriptions","SELECT id,workspace_id,account_id,amount_minor,state,provider_session_id,created_at,updated_at FROM checkout_attempts WHERE state IN ('creating','open','uncertain')"+filter+" ORDER BY CASE state WHEN 'uncertain' THEN 0 WHEN 'creating' THEN 1 ELSE 2 END,created_at,id LIMIT 101"],
   ["tips","SELECT id,workspace_id,account_id,amount_minor,state,provider_session_id,created_at,updated_at FROM tip_attempts WHERE state IN ('creating','open','uncertain')"+filter+" ORDER BY CASE state WHEN 'uncertain' THEN 0 WHEN 'creating' THEN 1 ELSE 2 END,created_at,id LIMIT 101"],
   ["refunds","SELECT id,workspace_id,provider_payment_id,reason_category,status,created_at FROM refund_reviews WHERE status IN ('pending','approved')"+filter+" ORDER BY created_at,id LIMIT 101"],
   ["cancelledSubscriptions","SELECT workspace_id,provider_subscription_id,plan_key,period_end FROM billing_accounts WHERE status='cancelled' AND provider_subscription_id IS NOT NULL"+filter+" ORDER BY period_end,workspace_id LIMIT 101"],
   ["disputes","SELECT d.dispute_id,p.provider_payment_id,p.workspace_id,p.purpose,d.amount_minor,d.currency,d.provider_status AS status,d.due_at,d.observed_at FROM payment_dispute_observations d JOIN payment_ledger p ON p.provider_payment_id=d.payment_id WHERE NOT EXISTS (SELECT 1 FROM payment_dispute_observations later WHERE later.dispute_id=d.dispute_id AND (later.observed_at>d.observed_at OR (later.observed_at=d.observed_at AND later.rowid>d.rowid)))"+(workspace===null?"":" AND p.workspace_id=?")+" ORDER BY d.observed_at DESC,d.dispute_id LIMIT 101"]
  ];
  const results=await Promise.all(queries.map(([,sql])=>env.DB.prepare(sql).bind(...params).all()));
  const queues={};
  for(let i=0;i<queries.length;i++){
   const r=results[i];if(!r.success||!Array.isArray(r.results))throw Error('Query failed');
   queues[queries[i][0]]={records:r.results.slice(0,100),truncated:r.results.length>100};
  }
  return reply({testMode:true,readOnly:true,observedAt:now,queues,providerStateVerified:false,recoveryEnabled:env.PAYMENT_SANDBOX_INSPECTION_ENABLED==='true'&&env.PAYMENT_SANDBOX_RECOVERY_ENABLED==='true'&&env.PAYMENT_SANDBOX_ADMIN_ENABLED==='true'&&typeof env.STRIPE_TEST_SECRET==='string'&&/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET)});
 }catch{return reply({error:'Reconciliation unavailable.'},503);}
}

export async function onRequestPost({request,env}){
 const origin=sandboxRequestOrigin(request,env);
 if(!origin||env.PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED!=='true'||env.PAYMENT_SANDBOX_INSPECTION_ENABLED!=='true'||env.PAYMENT_SANDBOX_RECOVERY_ENABLED!=='true'||typeof env.STRIPE_TEST_SECRET!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET))return reply({error:'Recovery unavailable.'},503);
 if(request.headers.get('Origin')!==origin)return reply({error:'Origin denied.'},403);
 try{
  if(!await sandboxMarkerVerified(env.DB,origin))return reply({error:'Recovery unavailable.'},503);
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  if(!sandboxAdminAllowed(env,account,{requireAdminEnabled:true}))return reply({error:'Forbidden.'},403);
  let body;
  try{
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
   const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();throw Error('Too large');}s+=decoder.decode(value,{stream:true});}body=JSON.parse(s+decoder.decode());}finally{reader.releaseLock();}
  }catch{return reply({error:'Invalid request.'},400);}
  // An independently scoped operator may recover only one sealed, expired,
  // unpaid fictional tax Checkout with a lost response. The original recovery
  // remains unchanged; no session ID or override comes from the browser.
  if(body?.action==='recover_ambiguous_tax_expiry'){
   if(!body||Object.keys(body).length!==3||Object.keys(body).some(k=>!['action','attemptId','confirm'].includes(k))||
     !valid(body.attemptId)||body.confirm!=='RECOVER VERIFIED UNPAID STAGING CHECKOUT')return reply({error:'Explicit recovery confirmation required.'},400);
   const result=await recoverAmbiguousTaxSandboxCheckout({env,request,actor:account,attemptId:body.attemptId,now});
   return result.recovered?reply({testMode:true,recovered:true,replayed:result.replayed,charged:false,entitlementsChanged:false}):reply({error:'Recovery requires individual review.'},409);
  }
  if(body?.action!=='recover_expired'||!['subscription','tip'].includes(body.kind)||!valid(body.attemptId)||body.confirm!==true)return reply({error:'Explicit recovery confirmation required.'},400);
  try{
   const r=await recoverExpiredCheckout({db:env.DB,kind:body.kind,attemptId:body.attemptId,actor:account,secret:env.STRIPE_TEST_SECRET,now});
   if(!r.recovered)return reply({error:'Recovery requires individual review.'},409);
   return reply({testMode:true,recovered:true,charged:false,entitlementsChanged:false});
  }catch{return reply({error:'Recovery not recorded; refresh and review.'},409);}
 }catch{return reply({error:'Recovery unavailable.'},503);}
}
