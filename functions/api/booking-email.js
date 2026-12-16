import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {bookingEmailConfigured} from '../../server-preparation/booking-email.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const guard="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin'))";
function ready(env){
 const cap=Number(env.BOOKING_EMAIL_DAILY_LIMIT??0);
 return bookingEmailConfigured(env)&&Number.isSafeInteger(cap)&&cap>=1&&cap<=1000;
}
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Notification service unavailable.'},503)};
 const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 const workspace=new URL(request.url).searchParams.get('workspace');
 if(!workspace||workspace.length>128)return {error:reply({error:'Invalid workspace.'},400)};
 if(!await env.DB.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin')").bind(workspace,account).first())return {error:reply({error:'Access denied.'},403)};
 return {db:env.DB,workspace,account};
}
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw Error('JSON required');
 const reader=request.body?.getReader();if(!reader)throw Error('Missing body');
 const decoder=new TextDecoder();let size=0,text='';
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();throw Error('Body too large');}text+=decoder.decode(value,{stream:true});}
 return JSON.parse(text+decoder.decode());
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account}=c;
  const settings=await db.prepare("SELECT enabled,revision FROM booking_email_settings WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account).first();
  const history=await db.prepare("SELECT a.request_id,a.kind,a.state,a.attempted_at,a.finished_at,s.starts_at,s.service FROM booking_email_attempts a JOIN booking_requests r ON r.id=a.request_id JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.workspace_id=? AND "+guard+" ORDER BY a.attempted_at DESC,a.request_id,a.kind LIMIT 101").bind(workspace,workspace,account).all();
  if(!history.success||!Array.isArray(history.results))throw Error('History lookup failed');
  return reply({settings:settings??{enabled:0,revision:0},providerConfigured:ready(env),history:history.results.slice(0,100),truncated:history.results.length>100});
 }catch{return reply({error:'Notification service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account}=c;
  let data;try{data=await readBody(request);}catch{return reply({error:'Invalid request body.'},400);}
  if(!data||typeof data.enabled!=='boolean'||!Number.isSafeInteger(data.revision)||data.revision<0||data.revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid settings.'},400);
  if(data.enabled&&!ready(env))return reply({error:'Email sending is not configured by the platform.'},503);
  const prerequisites=data.enabled?" AND EXISTS(SELECT 1 FROM booking_settings WHERE workspace_id=? AND enabled=1) AND EXISTS(SELECT 1 FROM website_lead_pages WHERE workspace_id=? AND enabled=1)":"";
  const extra=data.enabled?[workspace,workspace]:[];
  const result=data.revision===0
   ?await db.prepare("INSERT INTO booking_email_settings(workspace_id,enabled) SELECT ?,? WHERE "+guard+prerequisites+" ON CONFLICT(workspace_id) DO NOTHING").bind(workspace,Number(data.enabled),workspace,account,...extra).run()
   :await db.prepare("UPDATE booking_email_settings SET enabled=?,revision=revision+1 WHERE workspace_id=? AND revision=? AND "+guard+prerequisites).bind(Number(data.enabled),workspace,data.revision,workspace,account,...extra).run();
  if(!result.success)throw Error('Settings write failed');
  return result.meta?.changes===1?reply({saved:true,enabled:data.enabled,revision:data.revision+1}):reply({error:'Settings changed, access changed or booking is disabled. Refresh and retry.'},409);
 }catch{return reply({error:'Unable to save notification settings.'},503);}
}
