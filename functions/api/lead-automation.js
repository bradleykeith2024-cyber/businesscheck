import {validCustomerPayload} from '../../server-preparation/customer-validation.js';
import {bookingSyncState,syncBookingBatch} from '../../server-preparation/booking-crm-sync.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {readDocument,updateDocument} from '../../server-preparation/workspace-access.js';
import {syncState,syncLeadBatch} from '../../server-preparation/lead-crm-sync.js';
import {followUpDelays} from '../../lead-followups.js';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const guard="EXISTS (SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin'))";
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Customer service unavailable.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 const workspace=new URL(request.url).searchParams.get('workspace');
 if(!workspace||workspace.length>128)return {error:reply({error:'Invalid workspace.'},400)};
 const role=await env.DB.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role IN ('owner','admin')").bind(workspace,account).first();
 if(!role)return {error:reply({error:'Access denied.'},403)};
 return {db:env.DB,account,workspace,now};
}
async function load(c){
 const doc=await readDocument(c.db,c.account,c.workspace,'customers'),payload=doc?JSON.parse(doc.payload):{records:[]};
 if(!validCustomerPayload(payload))throw Error('Invalid customer document');
 return {payload,revision:doc?.revision??0};
}
async function save(c,doc,payload){
 if(!validCustomerPayload(payload))throw Error('Invalid customer document');
 if(new TextEncoder().encode(JSON.stringify(payload)).length>1000000)throw Error('Customer document capacity reached');
 if(doc.revision)return updateDocument(c.db,c.account,c.workspace,'customers',payload,doc.revision);
 const result=await c.db.prepare("INSERT INTO workspace_documents(workspace_id,document_key,payload) SELECT ?,'customers',? WHERE "+guard+" ON CONFLICT(workspace_id,document_key) DO NOTHING").bind(c.workspace,JSON.stringify(payload),c.workspace,c.account).run();
 return result.meta?.changes===1;
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account,now}=c,doc=await load(c),state=syncState(doc.payload);
  const counts=await db.prepare("SELECT COUNT(CASE WHEN status='new' THEN 1 END) AS new_count,COUNT(CASE WHEN (status='contacted' AND updated_at<=?) OR (status='quoted' AND updated_at<=?) THEN 1 END) AS due_count FROM website_leads WHERE workspace_id=? AND "+guard).bind(now-followUpDelays.contacted,now-followUpDelays.quoted,workspace,workspace,account).first();
  let bookings=null;
  try{bookings=await db.prepare("SELECT COUNT(CASE WHEN r.status='pending' THEN 1 END) AS pending_count,COUNT(CASE WHEN r.status='confirmed' AND s.starts_at>=? AND s.starts_at<=? THEN 1 END) AS upcoming_count FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.workspace_id=? AND "+guard).bind(now,now+86400,workspace,workspace,account).first();}catch{/* Booking migration may not yet be installed. */}
  let contactDue=null;
  try{const tasks=await db.prepare("SELECT COUNT(CASE WHEN r.status='confirmed' AND s.starts_at>? AND NOT EXISTS(SELECT 1 FROM booking_contact_log l WHERE l.request_id=r.id AND l.kind='confirmation') AND NOT EXISTS(SELECT 1 FROM booking_email_attempts a WHERE a.request_id=r.id AND a.kind='confirmation' AND a.state IN ('accepted','sending','uncertain')) THEN 1 END) AS confirmations,COUNT(CASE WHEN r.status='confirmed' AND s.starts_at>? AND s.starts_at<=? AND NOT EXISTS(SELECT 1 FROM booking_contact_log l WHERE l.request_id=r.id AND l.kind='reminder') AND NOT EXISTS(SELECT 1 FROM booking_email_attempts a WHERE a.request_id=r.id AND a.kind='reminder' AND a.state IN ('accepted','sending','uncertain')) THEN 1 END) AS reminders FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.workspace_id=? AND "+guard).bind(now,now,now+86400,workspace,workspace,account).first();if(tasks)contactDue={confirmations:Number(tasks.confirmations),reminders:Number(tasks.reminders)};}catch{/* Contact or email history unavailable: do not report potentially misleading due counts. */}
  return reply({enabled:state.enabled,bookingEnabled:bookingSyncState(doc.payload).enabled,newCount:Number(counts?.new_count??0),dueCount:Number(counts?.due_count??0),pendingBookings:bookings?Number(bookings.pending_count):null,upcomingBookings:bookings?Number(bookings.upcoming_count):null,bookingContactDue:contactDue});
 }catch{return reply({error:'Notification service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,workspace,account}=c,action=new URL(request.url).searchParams.get('action'),doc=await load(c),state=syncState(doc.payload);
  if(action==='enable'||action==='disable'){
   const enabled=action==='enable';
   if(state.enabled===enabled)return reply({enabled});
   if(!await save(c,doc,{...doc.payload,websiteLeadSync:{enabled,seen:state.seen}}))return reply({error:'Customer records changed; retry.'},409);
   return reply({enabled});
  }
  const bookingState=bookingSyncState(doc.payload);
  if(action==='booking-enable'||action==='booking-disable'){
   const enabled=action==='booking-enable';
   if(bookingState.enabled===enabled)return reply({bookingEnabled:enabled});
   if(enabled){await db.prepare("SELECT id FROM booking_requests WHERE workspace_id=? AND "+guard+" LIMIT 1").bind(workspace,workspace,account).first();}
   if(!await save(c,doc,{...doc.payload,bookingCrmSync:{enabled,seen:bookingState.seen}}))return reply({error:'Customer records changed; retry.'},409);
   return reply({bookingEnabled:enabled});
  }
  if(action==='booking-sync'){
   if(!bookingState.enabled)return reply({bookingEnabled:false,added:0,matched:0,paused:false});
   const rows=await db.prepare("SELECT r.id,r.name,r.phone,r.email,r.status,s.service FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id WHERE r.workspace_id=? AND "+guard+" AND r.status='confirmed' AND s.ends_at>? AND r.id NOT IN (SELECT value FROM json_each(?)) ORDER BY s.starts_at,r.id LIMIT 50").bind(workspace,workspace,account,c.now,JSON.stringify(bookingState.seen)).all();
   if(!rows.success||!Array.isArray(rows.results))throw Error('Booking lookup failed');
   const batch=syncBookingBatch(doc.payload,rows.results,new Date(c.now*1000).toISOString(),()=>crypto.randomUUID());
   if((batch.added||batch.matched)&&!await save(c,doc,batch.payload))return reply({error:'Customer records changed; retry.'},409);
   return reply({bookingEnabled:true,added:batch.added,matched:batch.matched,paused:batch.paused});
  }
  if(action!=='sync')return reply({error:'Invalid action.'},400);
  if(!state.enabled)return reply({enabled:false,added:0,matched:0,paused:false});
  const result=await db.prepare("SELECT id,name,phone,email,service_request FROM website_leads WHERE workspace_id=? AND "+guard+" AND status IN ('new','contacted','quoted') AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY created_at,id LIMIT 50").bind(workspace,workspace,account,JSON.stringify(state.seen)).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Lead lookup failed');
  const batch=syncLeadBatch(doc.payload,result.results,new Date(c.now*1000).toISOString(),()=>crypto.randomUUID());
  if((batch.added||batch.matched)&&!await save(c,doc,batch.payload))return reply({error:'Customer records changed; retry.'},409);
  return reply({enabled:true,added:batch.added,matched:batch.matched,paused:batch.paused});
 }catch{return reply({error:'CRM sync unavailable.'},503);}
}
