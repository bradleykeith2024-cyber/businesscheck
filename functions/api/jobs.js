import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=128;
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const fields="j.id,j.title,j.scheduled_date,j.location,j.instructions,j.assigned_account_id,j.status,j.revision";
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Customer authentication is not enabled.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 const workspace=new URL(request.url).searchParams.get('workspace');
 if(!validId(workspace))return {error:reply({error:'Invalid workspace.'},400)};
 return {db:env.DB,account,workspace,now};
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace}=c;
  const month=new URL(request.url).searchParams.get("month")||"";
  if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return reply({error:"Invalid month."},400);
  // Members may see their assignments only. All reads require current membership.
  const result=await db.prepare("SELECT "+fields+" FROM scheduled_jobs j JOIN memberships m ON m.workspace_id=j.workspace_id WHERE j.workspace_id=? AND m.account_id=? AND (m.role IN ('owner','admin') OR j.assigned_account_id=m.account_id) AND (?=\'\' OR substr(j.scheduled_date,1,7)=?) ORDER BY j.scheduled_date DESC,j.id LIMIT 201").bind(workspace,account,month,month).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Lookup failed');
  return reply({jobs:result.results.slice(0,200),truncated:result.results.length>200});
 }catch{return reply({error:'Job service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,now}=c;
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'JSON required.'},415);
  const reader=request.body?.getReader();if(!reader)return reply({error:'Missing request.'},400);
  let bytes=0,body='';const decoder=new TextDecoder();
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>16384){await reader.cancel();return reply({error:'Request too large.'},413);}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();
  let data;try{data=JSON.parse(body);}catch{return reply({error:'Invalid JSON.'},400);}
  const title=typeof data?.title==='string'?data.title.trim():'',date=data?.scheduled_date,location=data?.location??'',instructions=data?.instructions??'',assignee=data?.assigned_account_id??null;
  if(!title||title.length>160||!validDate(date)||typeof location!=='string'||location.length>300||typeof instructions!=='string'||instructions.length>2000||(assignee!==null&&!validId(assignee)))return reply({error:'Invalid job details.'},400);
  const id=crypto.randomUUID();
  const result=await db.prepare("INSERT INTO scheduled_jobs(id,workspace_id,title,scheduled_date,location,instructions,assigned_account_id,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role IN ('owner','admin')) AND (? IS NULL OR EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=?))").bind(id,workspace,title,date,location.trim(),instructions.trim(),assignee,now,now,workspace,account,assignee,workspace,assignee).run();
  return result.meta?.changes===1?reply({id,revision:1},201):reply({error:'Job unavailable or assignment denied.'},409);
 }catch{return reply({error:'Job service unavailable.'},503);}
}

export async function onRequestPatch({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,now}=c,p=new URL(request.url).searchParams;
  const id=p.get('id'),revision=Number(p.get('revision')),status=p.get('status');
  if(!validId(id)||!Number.isSafeInteger(revision)||revision<1||revision>=Number.MAX_SAFE_INTEGER||!['scheduled','in_progress','completed','cancelled'].includes(status))return reply({error:'Invalid job change.'},400);
  const result=await db.prepare("UPDATE scheduled_jobs SET status=?,revision=revision+1,updated_at=? WHERE id=? AND workspace_id=? AND revision=? AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=scheduled_jobs.workspace_id AND m.account_id=? AND (m.role IN ('owner','admin') OR (scheduled_jobs.assigned_account_id=m.account_id AND ((scheduled_jobs.status='scheduled' AND ?='in_progress') OR (scheduled_jobs.status='in_progress' AND ?='completed')))))").bind(status,now,id,workspace,revision,account,status,status).run();
  return result.meta?.changes===1?reply({revision:revision+1}):reply({error:'Job unavailable, status denied or revision conflict.'},409);
 }catch{return reply({error:'Job service unavailable.'},503);}
}

export async function onRequestPut({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,workspace,now}=c,p=new URL(request.url).searchParams;
  const id=p.get('id'),revision=Number(p.get('revision'));
  if(!validId(id)||!Number.isSafeInteger(revision)||revision<1||revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid revision or job.'},400);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'JSON required.'},415);
  const reader=request.body?.getReader();if(!reader)return reply({error:'Missing request.'},400);
  let bytes=0,body='';const decoder=new TextDecoder();
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>16384){await reader.cancel();return reply({error:'Request too large.'},413);}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();
  let data;try{data=JSON.parse(body);}catch{return reply({error:'Invalid JSON.'},400);}
  if(!data||typeof data!=='object'||Array.isArray(data))return reply({error:'Invalid job details.'},400);
  const title=typeof data.title==='string'?data.title.trim():'',date=data.scheduled_date,location=data.location??'',instructions=data.instructions??'',changeAssignee=Object.hasOwn(data,'assigned_account_id'),assignee=data.assigned_account_id??null;
  if(!title||title.length>160||!validDate(date)||typeof location!=='string'||location.length>300||typeof instructions!=='string'||instructions.length>2000||(assignee!==null&&!validId(assignee)))return reply({error:'Invalid job details.'},400);
  const result=await db.prepare("UPDATE scheduled_jobs SET title=?,scheduled_date=?,location=?,instructions=?,assigned_account_id=CASE WHEN ?=1 THEN ? ELSE assigned_account_id END,revision=revision+1,updated_at=? WHERE id=? AND workspace_id=? AND revision=? AND status IN ('scheduled','in_progress') AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=scheduled_jobs.workspace_id AND m.account_id=? AND (m.role='owner' OR (m.role='admin' AND ?=0))) AND (?=0 OR ? IS NULL OR EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=scheduled_jobs.workspace_id AND m.account_id=?))").bind(title,date,location.trim(),instructions.trim(),Number(changeAssignee),assignee,now,id,workspace,revision,account,Number(changeAssignee),Number(changeAssignee),assignee,assignee).run();
  return result.meta?.changes===1?reply({revision:revision+1}):reply({error:'Job unavailable, edit denied or revision conflict.'},409);
 }catch{return reply({error:'Job service unavailable.'},503);}
}
