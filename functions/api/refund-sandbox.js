import {taxModeRequested,taxSandboxRouteConfig,taxSandboxSchema} from '../../server-preparation/stripe-tax-sandbox-routing.js';
import {controlledTaxPair} from '../../server-preparation/stripe-tax-sandbox-checkout.js';
import {sandboxAdminAllowed} from '../../server-preparation/sandbox-access.js';
import {confirmedBillingWrite} from '../../server-preparation/billing-write-confirmation.js';
import {sandboxConfig} from './payment-sandbox.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {approveSatisfactionRefund} from '../../server-preparation/satisfaction-refunds.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v);
const admin=(env,account)=>sandboxAdminAllowed(env,account,{requireAdminEnabled:true});
async function context(request,env){
 const cfg=await sandboxConfig(request,env);
 if(!cfg)return {error:reply({error:'Sandbox refunds unavailable.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(cfg.db,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 return {...cfg,account,now};
}
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
 const r=request.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let size=0,s='';
 try{while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>2048){await r.cancel();throw Error('Too large');}s+=d.decode(value,{stream:true});}return JSON.parse(s+d.decode());}finally{r.releaseLock();}
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const p=new URL(request.url).searchParams;
  if(p.get('admin')==='true'){
   if(!admin(env,c.account))return reply({error:'Forbidden.'},403);
   const r=await c.db.prepare("SELECT q.review_id,q.workspace_id,q.category,q.requested_at,r.status,p.gross_minor,p.currency FROM customer_refund_requests q JOIN refund_reviews r ON r.id=q.review_id JOIN payment_ledger p ON p.provider_payment_id=q.payment_id WHERE r.status IN ('pending','approved') ORDER BY q.requested_at LIMIT 100").bind().all();
   if(!r.success||!Array.isArray(r.results))throw Error('Query failed');
   return reply({testMode:true,reviews:r.results});
  }
  const workspace=p.get('workspace');if(!valid(workspace))return reply({error:'Invalid workspace.'},400);
  const membership=await c.db.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner'").bind(workspace,c.account).first();
  if(!membership)return reply({error:'Not found.'},404);
  // Opaque attempt ID identifies initial subscription purchases, never card data.
  const r=await c.db.prepare("SELECT a.id AS purchaseId,p.gross_minor AS amountMinor,i.paid_at AS paidAt,q.review_id AS reviewId,r.status AS reviewStatus FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id JOIN payment_ledger p ON p.provider_payment_id=i.payment_id AND p.workspace_id=a.workspace_id LEFT JOIN customer_refund_requests q ON q.payment_id=i.payment_id LEFT JOIN refund_reviews r ON r.id=q.review_id WHERE a.workspace_id=? AND a.account_id=? ORDER BY i.paid_at DESC LIMIT 50").bind(workspace,c.account).all();
  if(!r.success||!Array.isArray(r.results))throw Error('Query failed');
  return reply({testMode:true,purchases:r.results});
 }catch{return reply({error:'Sandbox refunds unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  if(request.headers.get('Origin')!==c.origin)return reply({error:'Origin denied.'},403);
  let b;try{b=await readBody(request);}catch{return reply({error:'Invalid request.'},400);}
  if(!b||typeof b!=='object'||Array.isArray(b))return reply({error:'Invalid request.'},400);
  const schema=await taxSandboxSchema(c.db),experiment=taxModeRequested(env)||schema!=='absent';
  const tc=experiment?taxSandboxRouteConfig(env):null;
  if(experiment&&(schema!=='installed'||!tc))return reply({error:'Controlled tax refund unavailable.'},503);
  if(b.action==='approve'){
   if(!admin(env,c.account))return reply({error:'Forbidden.'},403);
   if(!valid(b.reviewId))return reply({error:'Invalid review.'},400);
   const row=await c.db.prepare("SELECT requested_at,account_id,workspace_id,category FROM customer_refund_requests WHERE review_id=?").bind(b.reviewId).first();
   if(!row||row.account_id===c.account||row.category!=='satisfaction'||(experiment&&!controlledTaxPair(tc.pairs,row.account_id,row.workspace_id)))return reply({error:'Individual review required.'},409);
   try{await approveSatisfactionRefund(c.db,{reviewId:b.reviewId,actor:c.account,requestedAt:row.requested_at,now:c.now});}catch{return reply({error:'Review unavailable or no longer eligible.'},409);}
   return reply({testMode:true,approved:true,refundSent:false});
  }
  if(b.action!=='request'||!valid(b.workspace)||!valid(b.purchaseId)||!['satisfaction','billing_error','legal','other'].includes(b.category))return reply({error:'Invalid request.'},400);
  if(experiment&&!controlledTaxPair(tc.pairs,c.account,b.workspace))return reply({error:'Controlled tax refund unavailable.'},403);
  const reviewId=crypto.randomUUID();
  let r;
  try{
   r=await c.db.prepare("INSERT INTO customer_refund_requests(review_id,workspace_id,account_id,payment_id,category,requested_at) SELECT ?,a.workspace_id,a.account_id,i.payment_id,?,? FROM checkout_attempts a JOIN initial_subscription_activations i ON i.attempt_id=a.id WHERE a.id=? AND a.workspace_id=? AND a.account_id=? RETURNING review_id,workspace_id,account_id").bind(reviewId,b.category,c.now,b.purchaseId,b.workspace,c.account).run();
  }catch{return reply({error:'Request requires individual review or already exists.'},409);}
  if(r?.success===true&&Array.isArray(r.results)&&r.results.length===0)return reply({error:'Purchase unavailable.'},404);
  if(!confirmedBillingWrite(r,{review_id:reviewId,workspace_id:b.workspace,account_id:c.account}))return reply({error:'Refund request could not be confirmed. Refresh and review.'},503);
  return reply({testMode:true,reviewId,status:'pending',refundSent:false},201);
 }catch{return reply({error:'Sandbox refunds unavailable.'},503);}
}
