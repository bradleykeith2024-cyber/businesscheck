import {sandboxConfig} from './payment-sandbox.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {createFraudReview,decideFraudReview} from '../../server-preparation/fraud-review.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function isAdmin(env,account){
 if(env.PAYMENT_SANDBOX_ADMIN_ENABLED!=='true')return false;
 try{const ids=JSON.parse(env.PAYMENT_SANDBOX_ADMIN_ACCOUNTS||'[]');return Array.isArray(ids)&&ids.every(valid)&&ids.includes(account);}catch{return false;}
}
async function context(request,env){
 const cfg=await sandboxConfig(request,env);
 if(!cfg)return {error:reply({error:'Sandbox administration unavailable.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(cfg.db,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 if(!isAdmin(env,account))return {error:reply({error:'Forbidden.'},403)};
 return {...cfg,account,now};
}
async function smallJson(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,s='';
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();throw Error('Body too large');}s+=decoder.decode(value,{stream:true});}return JSON.parse(s+decoder.decode());}finally{reader.releaseLock();}
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const target=new URL(request.url).searchParams.get('account');
  if(target!==null&&!valid(target))return reply({error:'Invalid account reference.'},400);
  const q="SELECT r.id,r.account_id,r.evidence_ref,r.category,r.created_at,d.outcome,d.decided_at FROM fraud_reviews r LEFT JOIN fraud_review_decisions d ON d.review_id=r.id";
  const result=await c.db.prepare(q+(target!==null?' WHERE r.account_id=?':'')+" ORDER BY d.outcome IS NOT NULL,r.created_at DESC,r.id LIMIT 101").bind(...(target!==null?[target]:[])).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Review query failed');
  let restrictions=[];
  if(target!==null){
   const r=await c.db.prepare("SELECT kind,reason,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=? ORDER BY starts_at DESC LIMIT 100").bind(target).all();
   if(!r.success||!Array.isArray(r.results))throw Error('Restriction query failed');
   restrictions=r.results;
  }
  return reply({testMode:true,reviews:result.results.slice(0,100),truncated:result.results.length>100,restrictions});
 }catch{return reply({error:'Sandbox administration unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  if(request.headers.get('Origin')!==c.origin)return reply({error:'Origin denied.'},403);
  let b;try{b=await smallJson(request);}catch{return reply({error:'Invalid request.'},400);}
  if(!b||typeof b!=='object'||Array.isArray(b))return reply({error:'Invalid request.'},400);
  const principal={accountId:c.account},authorizeAdmin=p=>p===principal&&isAdmin(env,c.account);
  if(b.action==='create'){
   if(!valid(b.accountId)||b.accountId===c.account||!valid(b.evidenceRef)||!['payment_fraud','account_abuse','other'].includes(b.category))return reply({error:'Invalid review.'},400);
   const reviewId=crypto.randomUUID();
   try{await createFraudReview(c.db,{principal,authorizeAdmin,reviewId,accountId:b.accountId,evidenceRef:b.evidenceRef,category:b.category,now:c.now});}catch{return reply({error:'Review could not be recorded.'},409);}
   return reply({testMode:true,created:true,reviewId,restrictionApplied:false},201);
  }
  if(b.action==='decide'){
   if(!valid(b.reviewId)||!['confirmed','dismissed'].includes(b.outcome)||b.reviewedEvidence!==true)return reply({error:'An explicit evidence review is required.'},400);
   try{await decideFraudReview(c.db,{principal,authorizeAdmin,reviewId:b.reviewId,outcome:b.outcome,now:c.now});}catch{return reply({error:'Decision unavailable or already recorded.'},409);}
   return reply({testMode:true,recorded:true,restrictionApplied:b.outcome==='confirmed'});
  }
  return reply({error:'Invalid action.'},400);
 }catch{return reply({error:'Sandbox administration unavailable.'},503);}
}
