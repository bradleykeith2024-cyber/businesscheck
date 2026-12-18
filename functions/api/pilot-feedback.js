import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const fields=['profile_completed','customer_test_completed','quote_test_completed','job_test_completed'];
export function validFeedback(v){
 return !!v&&fields.every(k=>typeof v[k]==='boolean')&&Number.isInteger(v.ease)&&v.ease>=1&&v.ease<=5&&['yes','maybe','no'].includes(v.return_intent)&&['yes','maybe','no','not_answered'].includes(v.payment_interest)&&['none','login','navigation','profile','customers','quotes','jobs','other'].includes(v.blocker);
}
async function handle({request,env},post){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.CUSTOMER_PILOT_ENABLED!=='true'||env.PILOT_FEEDBACK_ENABLED!=='true'||!env.DB)return reply({error:'Pilot feedback unavailable.'},503);
 const url=new URL(request.url);
 if(post&&request.headers.get('Origin')!==url.origin)return reply({error:'Origin denied.'},403);
 try{
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  if(!post&&url.searchParams.get('summary')==='true'){
   let admins;try{admins=JSON.parse(env.PILOT_FEEDBACK_ADMIN_ACCOUNTS||'[]');}catch{return reply({error:'Forbidden.'},403);}
   if(!Array.isArray(admins)||!admins.every(valid)||!admins.includes(account))return reply({error:'Forbidden.'},403);
   const totals=await env.DB.prepare("SELECT COUNT(*) AS responses, COALESCE(SUM(profile_completed),0) AS profiles, COALESCE(SUM(customer_test_completed),0) AS customers, COALESCE(SUM(quote_test_completed),0) AS quotes, COALESCE(SUM(job_test_completed),0) AS jobs, AVG(ease) AS average_ease, COALESCE(SUM(return_intent='yes'),0) AS would_return, COALESCE(SUM(payment_interest='yes'),0) AS interested_in_paying FROM pilot_feedback").bind().first();
   const blockers=await env.DB.prepare("SELECT blocker,COUNT(*) AS responses FROM pilot_feedback GROUP BY blocker ORDER BY responses DESC,blocker").bind().all();
   if(!totals||!blockers.success)throw Error('Summary unavailable');
   return reply({summary:totals,blockers:blockers.results,selfReported:true});
  }
  const workspace=url.searchParams.get('workspace');
  if(!valid(workspace))return reply({error:'Invalid workspace.'},400);
  if(!post){
   // Read through the owner membership in the same SQL statement, including when no response exists.
   const row=await env.DB.prepare("SELECT f.workspace_id AS feedback_workspace,f.profile_completed,f.customer_test_completed,f.quote_test_completed,f.job_test_completed,f.ease,f.return_intent,f.payment_interest,f.blocker,f.updated_at FROM memberships m LEFT JOIN pilot_feedback f ON f.workspace_id=m.workspace_id WHERE m.workspace_id=? AND m.account_id=? AND m.role='owner'").bind(workspace,account).first();
   if(!row)return reply({error:'Forbidden.'},403);
   const {feedback_workspace,...feedback}=row;
   return reply({feedback:feedback_workspace?{...feedback,...Object.fromEntries(fields.map(k=>[k,feedback[k]===1]))}:null,voluntary:true});
  }
  const owner=await env.DB.prepare("SELECT 1 AS allowed FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner'").bind(workspace,account).first();
  if(!owner)return reply({error:'Forbidden.'},403);
  let body;
  try{
   if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
   const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,s='';
   try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();throw Error('Too large');}s+=decoder.decode(value,{stream:true});}body=JSON.parse(s+decoder.decode());}finally{reader.releaseLock();}
  }catch{return reply({error:'Invalid request.'},400);}
  if(body?.action==='clear'){
   const r=await env.DB.prepare("DELETE FROM pilot_feedback WHERE workspace_id=? AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')").bind(workspace,workspace,account).run();
   if(!r.success)throw Error('Delete failed');
   if(r.meta?.changes===0){const stillOwner=await env.DB.prepare("SELECT 1 AS allowed FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner'").bind(workspace,account).first();if(!stillOwner)return reply({error:'Forbidden.'},403);}
   else if(r.meta?.changes!==1)throw Error('Unexpected delete count');
   return reply({cleared:true});
  }
  if(body?.action!=='submit'||body.consent!==true||!validFeedback(body))return reply({error:'Voluntary valid feedback required.'},400);
  const r=await env.DB.prepare("INSERT INTO pilot_feedback(workspace_id,profile_completed,customer_test_completed,quote_test_completed,job_test_completed,ease,return_intent,payment_interest,blocker,updated_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner') ON CONFLICT(workspace_id) DO UPDATE SET profile_completed=excluded.profile_completed,customer_test_completed=excluded.customer_test_completed,quote_test_completed=excluded.quote_test_completed,job_test_completed=excluded.job_test_completed,ease=excluded.ease,return_intent=excluded.return_intent,payment_interest=excluded.payment_interest,blocker=excluded.blocker,updated_at=excluded.updated_at").bind(workspace,...fields.map(k=>body[k]?1:0),body.ease,body.return_intent,body.payment_interest,body.blocker,now,workspace,account).run();
  if(!r.success||r.meta?.changes!==1)return reply({error:'Feedback not saved.'},409);
  return reply({saved:true});
 }catch{return reply({error:'Pilot feedback unavailable.'},503);}
}
export const onRequestGet=context=>handle(context,false);
export const onRequestPost=context=>handle(context,true);
