import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {takeRateSlot} from '../../server-preparation/rate-limit.js';
import {validDocumentKey} from '../../server-preparation/workspace-access.js';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(body,status=200)=>Response.json(body,{status,headers});
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const ownerGuard="EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role='owner')";
const ownerQuery="SELECT w.id,w.name FROM workspaces w WHERE w.id=? AND "+ownerGuard;
const maxRows=250;
const maxBytes=8_000_000;
// Each statement selects only explicitly reviewed fields from the selected workspace.
// Never include identity provider identifiers, credential material, security logs, other
// workspaces, internal reviews, provider API IDs, or payment instrument details.
const exportsBySection=Object.freeze({
 documents:[
  ['documents','SELECT document_key,payload,revision,updated_at FROM workspace_documents WHERE workspace_id=?','document_key']
 ],
 jobs:[
  ['jobs','SELECT id,title,scheduled_date,location,instructions,assigned_account_id,status,revision,created_at,updated_at FROM scheduled_jobs WHERE workspace_id=?','id']
 ],
 leads:[
  ['website','SELECT slug,business_name,service_summary,service_area,phone,trust_statement,privacy_url,enabled,revision,updated_at FROM website_lead_pages WHERE workspace_id=?','slug'],
  ['leads','SELECT id,name,phone,email,service_request,preferred_contact,status,created_at,updated_at,revision FROM website_leads WHERE workspace_id=?','id'],
  ['email_settings','SELECT enabled,revision FROM lead_email_settings WHERE workspace_id=?','revision'],
  ['email_consent','SELECT p.lead_id,p.consent_at,p.withdrawn_at FROM lead_email_permissions p JOIN website_leads l ON l.id=p.lead_id WHERE l.workspace_id=?','p.lead_id'],
  ['email_history','SELECT a.lead_id,a.lead_revision,a.lead_status,a.state,a.attempted_at,a.finished_at FROM lead_email_attempts a JOIN website_leads l ON l.id=a.lead_id WHERE l.workspace_id=?','a.lead_id']
 ],
 bookings:[
  ['settings','SELECT enabled,timezone,revision FROM booking_settings WHERE workspace_id=?','revision'],
  ['slots','SELECT id,starts_at,ends_at,service,active,revision FROM booking_slots WHERE workspace_id=?','id'],
  ['requests','SELECT id,slot_id,name,phone,email,preferred_contact,details,status,created_at,updated_at,revision FROM booking_requests WHERE workspace_id=?','id'],
  ['contact_history','SELECT c.request_id,c.kind,c.recorded_at FROM booking_contact_log c JOIN booking_requests b ON b.id=c.request_id WHERE b.workspace_id=?','c.request_id,c.kind'],
  ['email_settings','SELECT enabled,revision FROM booking_email_settings WHERE workspace_id=?','revision'],
  ['email_history','SELECT a.request_id,a.kind,a.state,a.attempted_at,a.finished_at FROM booking_email_attempts a JOIN booking_requests b ON b.id=a.request_id WHERE b.workspace_id=?','a.request_id,a.kind']
 ],
 signatures:[
  ['signatures','SELECT id,created_by,source_document_id,document_name,document_body,document_sha256,recipient_email,created_at,expires_at,revoked_at,signed_at,signed_by,signer_name,consent_version FROM signature_requests WHERE workspace_id=?','id']
 ],
 team:[
  ['members','SELECT m.account_id,m.role,a.email FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=?','m.account_id'],
  ['invitations','SELECT id,email,invited_by,created_at,expires_at,accepted_at,accepted_by,revoked_at FROM team_invitations WHERE workspace_id=?','id']
 ],
 billing:[
  ['membership','SELECT plan_key,status,period_end,updated_at FROM billing_accounts WHERE workspace_id=?','plan_key'],
  ['payment_summary','SELECT purpose,currency,gross_minor,refunded_minor,fee_minor,status,received_at,updated_at FROM payment_ledger WHERE workspace_id=?','received_at,provider_payment_id'],
  ['usage','SELECT period_key,ai_requests,search_requests FROM usage_periods WHERE workspace_id=?','period_key']
 ]
});
const pendingSql="SELECT id,requested_at FROM workspace_deletion_requests WHERE workspace_id=? AND cancelled_at IS NULL AND "+ownerGuard;
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')||!request.body)throw Error('JSON required');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,body='';
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();throw Error('Too large');}body+=decoder.decode(value,{stream:true});}return JSON.parse(body+decoder.decode());}
 finally{reader.releaseLock();}
}
function selectedQueries(section){
 if(typeof section!=='string')return null;
 if(Object.hasOwn(exportsBySection,section))return exportsBySection[section].map(([key,sql,order])=>({key,sql,order,params:[]}));
 if(section.startsWith('document:')&&validDocumentKey(section.slice(9)))return [{key:'documents',sql:'SELECT document_key,payload,revision,updated_at FROM workspace_documents WHERE workspace_id=? AND document_key=?',order:'document_key',params:[section.slice(9)]}];
 return null;
}
async function exportData(db,workspace,account,section,now){
 const queries=selectedQueries(section);
 if(!queries)return reply({error:'Invalid export section.'},400);
 const result=await db.batch([
  db.prepare(ownerQuery).bind(workspace,workspace,account),
  ...queries.map(({sql,order,params})=>db.prepare(sql+' AND '+ownerGuard+' ORDER BY '+order+' LIMIT '+(maxRows+1)).bind(workspace,...params,workspace,account))
 ]);
 if(result.some(r=>!r.success||!Array.isArray(r.results)))throw Error('Export query failed');
 if(!result[0].results[0])return reply({error:'Not found.'},404);
 const data={};
 for(const [i,{key}] of queries.entries()){
  const rows=result[i+1].results;
  if(rows.length>maxRows)return reply({error:'Export section is too large for self-service. Contact support.'},413);
  data[key]=key==='documents'?rows.map(row=>({...row,payload:JSON.parse(row.payload)})):rows;
 }
 const bundle={format:'businesscheck-workspace-export-v1',section,exportedAt:new Date(now*1000).toISOString(),workspace:result[0].results[0],data};
 const json=JSON.stringify(bundle);
 if(new TextEncoder().encode(json).byteLength>maxBytes)return reply({error:'Export section is too large for self-service. Export individual documents or contact support.'},413);
 return new Response(json,{status:200,headers:{...headers,'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="businesscheck-export.json"'}});
}
async function handle({request,env},post){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.WORKSPACE_PRIVACY_ENABLED!=='true'||!env.DB)return reply({error:'Data controls unavailable.'},503);
 const url=new URL(request.url);
 if(post&&request.headers.get('Origin')!==url.origin)return reply({error:'Origin denied.'},403);
 const workspace=url.searchParams.get('workspace');
 if(!valid(workspace))return reply({error:'Invalid workspace.'},400);
 try{
  const now=Math.floor(Date.now()/1000),db=env.DB,account=await authenticatedAccount(db,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  if(!await db.prepare(ownerQuery).bind(workspace,workspace,account).first())return reply({error:'Not found.'},404);
  if(!post){
   const results=await db.batch([db.prepare(ownerQuery).bind(workspace,workspace,account),db.prepare(pendingSql).bind(workspace,workspace,account)]);
   if(results.some(r=>!r.success||!Array.isArray(r.results)))throw Error('Status failed');
   if(!results[0].results[0])return reply({error:'Not found.'},404);
   return reply({pending:results[1].results[0]??null});
  }
  let body;try{body=await readBody(request);}catch{return reply({error:'Invalid request.'},400);}
  if(body?.action==='export'){
   if(!selectedQueries(body.section))return reply({error:'Invalid export section.'},400);
   const limit=await takeRateSlot(db,'workspace-export:'+account,now,600,30);
   if(!limit.allowed)return reply({error:'Too many exports. Try again later.'},429);
   return await exportData(db,workspace,account,body.section,now);
  }
  if(['request_deletion','cancel_deletion'].includes(body?.action)){
   const limit=await takeRateSlot(db,'workspace-deletion:'+account,now,3600,20);
   if(!limit.allowed)return reply({error:'Too many requests. Try again later.'},429);
  }
  if(body?.action==='request_deletion'&&body.confirmation==='REQUEST WORKSPACE DELETION'){
   const id=crypto.randomUUID();
   const r=await db.batch([
    db.prepare("INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at) SELECT ?,?,?,? WHERE "+ownerGuard+" ON CONFLICT(workspace_id) WHERE cancelled_at IS NULL DO NOTHING").bind(id,workspace,account,now,workspace,account),
    db.prepare(pendingSql).bind(workspace,workspace,account)
   ]);
   if(r.some(x=>!x.success))throw Error('Request failed');
   const pending=r[1].results[0];
   if(!pending)return reply({error:'Not found.'},404);
   return reply({pending,deletionPerformed:false},r[0].meta?.changes===1?201:200);
  }
  if(body?.action==='cancel_deletion'&&valid(body.requestId)){
   const r=await db.prepare("UPDATE workspace_deletion_requests SET cancelled_at=? WHERE workspace_id=? AND id=? AND cancelled_at IS NULL AND "+ownerGuard).bind(now,workspace,body.requestId,workspace,account).run();
   if(!r.success)throw Error('Cancellation failed');
   return r.meta?.changes===1?reply({pending:null,cancelled:true}):reply({error:'Request unavailable or already cancelled.'},409);
  }
  return reply({error:'Explicit valid action and confirmation required.'},400);
 }catch{return reply({error:'Data controls unavailable.'},503);}
}
export const onRequestGet=context=>handle(context,false);
export const onRequestPost=context=>handle(context,true);
