import {recurringBookingSlots} from '../../booking-recurrence.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {validateBookingSettings,validateBookingSlot,canTransitionBooking} from '../../server-preparation/online-booking.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const guard="EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role IN ('owner','admin'))";
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,128}$/.test(id);
const revision=value=>Number.isSafeInteger(value)&&value>=1&&value<Number.MAX_SAFE_INTEGER;
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Booking service unavailable.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 const params=new URL(request.url).searchParams,workspace=params.get('workspace');
 if(!workspace||workspace.length>128)return {error:reply({error:'Invalid workspace.'},400)};
 if(!await env.DB.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin')").bind(workspace,account).first())return {error:reply({error:'Access denied.'},403)};
 return {db:env.DB,workspace,account,now,params};
}
async function body(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))throw Error('JSON required');
 const reader=request.body?.getReader();if(!reader)throw Error('Missing body');
 const decoder=new TextDecoder();let size=0,text='';
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw Error('Body too large');}text+=decoder.decode(value,{stream:true});}
 return JSON.parse(text+decoder.decode());
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account,now}=c;
  const settings=await db.prepare("SELECT enabled,timezone,revision FROM booking_settings WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account).first();
  const page=await db.prepare("SELECT slug,enabled FROM website_lead_pages WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account).first();
  const slots=await db.prepare("SELECT s.id,s.starts_at,s.ends_at,s.service,s.active,s.revision,EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=s.id AND r.workspace_id=s.workspace_id AND r.status IN ('pending','confirmed','completed')) AS occupied FROM booking_slots s WHERE s.workspace_id=? AND s.ends_at>=? AND "+guard+" ORDER BY s.starts_at,s.id LIMIT 201").bind(workspace,now,workspace,account).all();
  const requests=await db.prepare("SELECT r.id,r.name,r.phone,r.email,r.details,r.preferred_contact,r.status,r.revision,r.created_at,s.starts_at,s.ends_at,s.service,(SELECT recorded_at FROM booking_contact_log WHERE request_id=r.id AND kind='confirmation') AS confirmation_recorded_at,(SELECT recorded_at FROM booking_contact_log WHERE request_id=r.id AND kind='reminder') AS reminder_recorded_at,(SELECT recorded_at FROM booking_contact_log WHERE request_id=r.id AND kind='decline') AS decline_recorded_at,(SELECT recorded_at FROM booking_contact_log WHERE request_id=r.id AND kind='cancellation') AS cancellation_recorded_at FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.workspace_id=? AND "+guard+" ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END,r.created_at DESC,r.id LIMIT 201").bind(workspace,workspace,account).all();
  if(!slots.success||!requests.success)throw Error('Lookup failed');
  const visibleRequests=requests.results.slice(0,200);
  let emailHistoryAvailable=false;
  try{
   const attempts=await db.prepare("SELECT a.request_id,a.kind,a.state,a.attempted_at FROM booking_email_attempts a JOIN booking_requests r ON r.id=a.request_id WHERE r.workspace_id=? AND "+guard+" AND a.request_id IN (SELECT value FROM json_each(?))").bind(workspace,workspace,account,JSON.stringify(visibleRequests.map(r=>r.id))).all();
   if(!attempts.success||!Array.isArray(attempts.results))throw Error('Email history lookup failed');
   const byRequest=new Map();
   for(const attempt of attempts.results){
    if(!byRequest.has(attempt.request_id))byRequest.set(attempt.request_id,{});
    if(['confirmation','reminder'].includes(attempt.kind))byRequest.get(attempt.request_id)[attempt.kind]={state:attempt.state,attempted_at:attempt.attempted_at};
   }
   for(const req of visibleRequests)req.email_attempts=byRequest.get(req.id)??{};
   emailHistoryAvailable=true;
  }catch{/* Keep the calendar accessible if the email migration or lookup is unavailable. */}
  return reply({settings:settings??{enabled:0,timezone:'UTC',revision:0},page:page??null,publicBookingEnabled:env.WEBSITE_BOOKING_ENABLED==='true'&&env.WEBSITE_LEADS_ENABLED==='true',slots:slots.results.slice(0,200),requests:visibleRequests,emailHistoryAvailable,truncated:slots.results.length>200||requests.results.length>200});
 }catch{return reply({error:'Booking service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account,now,params}=c,action=params.get('action');
  let data;try{data=await body(request);}catch{return reply({error:'Invalid request body.'},400);}
  if(!data||typeof data!=='object')return reply({error:'Invalid request.'},400);
  let result;
  if(action==='settings'){
   let settings;try{settings=validateBookingSettings(data);}catch{return reply({error:'Invalid settings.'},400);}
   if(data.revision!==0&&!revision(data.revision))return reply({error:'Invalid revision.'},400);
   if(settings.enabled&&(env.WEBSITE_BOOKING_ENABLED!=='true'||env.WEBSITE_LEADS_ENABLED!=='true'))return reply({error:'Public booking is disabled by the platform.'},503);
   const published=" AND EXISTS(SELECT 1 FROM website_lead_pages p WHERE p.workspace_id=? AND p.enabled=1)";
   const check=settings.enabled?published:"",extra=settings.enabled?[workspace]:[];
   result=data.revision===0
    ?await db.prepare("INSERT INTO booking_settings(workspace_id,enabled,timezone) SELECT ?,?,? WHERE "+guard+check+" ON CONFLICT(workspace_id) DO NOTHING").bind(workspace,Number(settings.enabled),settings.timezone,workspace,account,...extra).run()
    :await db.prepare("UPDATE booking_settings SET enabled=?,timezone=?,revision=revision+1 WHERE workspace_id=? AND revision=? AND "+guard+check).bind(Number(settings.enabled),settings.timezone,workspace,data.revision,workspace,account,...extra).run();
  }else if(action==='recurring'){
   const saved=await db.prepare("SELECT timezone,revision FROM booking_settings WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account).first();
   const timezone=saved?.timezone??'UTC',rev=saved?.revision??0;
   if(data.revision!==rev)return reply({error:'Booking settings changed.'},409);
   let generated;try{generated=recurringBookingSlots({...data,timezone});}catch{return reply({error:'Invalid recurring availability.'},400);}
   const skipped=[...generated.skipped],statements=[],valid=[];
   for(const raw of generated.slots){
    let slot;try{slot=validateBookingSlot(raw,now);}catch{skipped.push({startsAt:raw.startsAt,reason:'Outside the booking horizon or too soon.'});continue;}
    valid.push(slot);
    statements.push(db.prepare("INSERT INTO booking_slots(id,workspace_id,starts_at,ends_at,service) SELECT ?,?,?,?,? WHERE "+guard+" AND COALESCE((SELECT revision FROM booking_settings WHERE workspace_id=?),0)=? AND NOT EXISTS(SELECT 1 FROM booking_slots s WHERE s.workspace_id=? AND s.starts_at<? AND s.ends_at>? AND (s.active=1 OR EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=s.id AND r.workspace_id=s.workspace_id AND r.status IN ('pending','confirmed','completed')))) AND (SELECT COUNT(*) FROM booking_slots WHERE workspace_id=? AND active=1 AND ends_at>?)<200").bind(crypto.randomUUID(),workspace,slot.startsAt,slot.endsAt,slot.service,workspace,account,workspace,rev,workspace,slot.endsAt,slot.startsAt,workspace,now));
   }
   const results=statements.length?await db.batch(statements):[];
   let added=0;
   for(let i=0;i<results.length;i++){if(!results[i].success)throw Error('Batch write failed');if(results[i].meta?.changes===1)added++;else skipped.push({startsAt:valid[i].startsAt,reason:'Overlap, settings changed, access changed or capacity reached.'});}
   return reply({added,skipped});
  }else if(action==='slot'){
   let slot;try{slot=validateBookingSlot(data,now);}catch{return reply({error:'Invalid appointment slot.'},400);}
   result=await db.prepare("INSERT INTO booking_slots(id,workspace_id,starts_at,ends_at,service) SELECT ?,?,?,?,? WHERE "+guard+" AND NOT EXISTS(SELECT 1 FROM booking_slots s WHERE s.workspace_id=? AND s.starts_at<? AND s.ends_at>? AND (s.active=1 OR EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=s.id AND r.workspace_id=s.workspace_id AND r.status IN ('pending','confirmed','completed')))) AND (SELECT COUNT(*) FROM booking_slots WHERE workspace_id=? AND active=1 AND ends_at>?)<200").bind(crypto.randomUUID(),workspace,slot.startsAt,slot.endsAt,slot.service,workspace,account,workspace,slot.endsAt,slot.startsAt,workspace,now).run();
  }else if(action==='withdraw'){
   if(!validId(data.id)||!revision(data.revision))return reply({error:'Invalid slot.'},400);
   result=await db.prepare("UPDATE booking_slots SET active=0,revision=revision+1 WHERE id=? AND workspace_id=? AND revision=? AND active=1 AND "+guard+" AND NOT EXISTS(SELECT 1 FROM booking_requests r WHERE r.slot_id=booking_slots.id AND r.workspace_id=booking_slots.workspace_id AND r.status IN ('pending','confirmed','completed'))").bind(data.id,workspace,data.revision,workspace,account).run();
  }else if(action==='contact'){
   if(!validId(data.id)||!revision(data.revision)||!['confirmation','reminder','decline','cancellation'].includes(data.kind))return reply({error:'Invalid contact record.'},400);
   result=await db.prepare("INSERT INTO booking_contact_log(request_id,kind,recorded_at) SELECT r.id,?,? FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.id=? AND r.workspace_id=? AND r.revision=? AND "+guard+" AND ((?='confirmation' AND r.status='confirmed' AND s.starts_at>?) OR (?='reminder' AND r.status='confirmed' AND s.starts_at>? AND s.starts_at<=?) OR (?='decline' AND r.status='declined') OR (?='cancellation' AND r.status='cancelled')) ON CONFLICT(request_id,kind) DO NOTHING").bind(data.kind,now,data.id,workspace,data.revision,workspace,account,data.kind,now,data.kind,now,now+86400,data.kind,data.kind).run();
  }else if(action==='decision'){
   if(!validId(data.id)||!revision(data.revision))return reply({error:'Invalid booking.'},400);
   const old=await db.prepare("SELECT r.status,s.starts_at,s.ends_at FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.id=? AND r.workspace_id=? AND r.revision=? AND "+guard).bind(data.id,workspace,data.revision,workspace,account).first();
   if(!old||!canTransitionBooking(old.status,data.status,old.starts_at,old.ends_at,now))return reply({error:'Booking changed or invalid decision.'},409);
   result=await db.prepare("UPDATE booking_requests SET status=?,revision=revision+1,updated_at=? WHERE id=? AND workspace_id=? AND revision=? AND status=? AND "+guard).bind(data.status,now,data.id,workspace,data.revision,old.status,workspace,account).run();
  }else return reply({error:'Invalid action.'},400);
  if(!result.success)throw Error('Write failed');
  return result.meta?.changes===1?reply({saved:true}):reply({error:'Conflict, capacity limit or required published quote page missing. Refresh and retry.'},409);
 }catch{return reply({error:'Unable to save booking changes.'},503);}
}
