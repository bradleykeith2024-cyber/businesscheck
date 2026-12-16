import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {readDocument} from '../../server-preparation/workspace-access.js';
import {signatureDigest,signatureStatus,signatureConsentVersion} from '../../server-preparation/signature-snapshot.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validId=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s);
const validEmail=s=>typeof s==='string'&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const manager="EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=s.workspace_id AND m.account_id=? AND m.role IN ('owner','admin'))";
const recipient="EXISTS (SELECT 1 FROM accounts a WHERE a.id=? AND a.email=s.recipient_email COLLATE NOCASE AND EXISTS (SELECT 1 FROM account_identities ai WHERE ai.account_id=a.id))";
const fields="s.id,s.workspace_id,s.source_document_id,s.document_name,s.document_sha256,s.recipient_email,s.created_at,s.expires_at,s.revoked_at,s.signed_at,s.signer_name,s.consent_version";
async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.SIGNATURES_ENABLED!=='true'||!env.DB)return {error:reply({error:'Signing service not enabled.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 return {db:env.DB,account,now,params:new URL(request.url).searchParams};
}
async function readBody(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return null;
 const reader=request.body?.getReader();if(!reader)return null;
 let size=0,body='';const decoder=new TextDecoder();
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();return null;}body+=decoder.decode(value,{stream:true});}
 try{return JSON.parse(body+decoder.decode());}catch{return null;}
}
function decorate(row,now){return {...row,status:signatureStatus(row,now)};}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now,params}=c,id=params.get('id'),workspace=params.get('workspace');
  if(id!==null&&!validId(id)||workspace!==null&&!validId(workspace))return reply({error:'Invalid request.'},400);
  if(id!==null){
   const row=await db.prepare("SELECT "+fields+",s.document_body,w.name AS workspace_name FROM signature_requests s JOIN workspaces w ON w.id=s.workspace_id WHERE s.id=? AND ("+manager+" OR (s.revoked_at IS NULL AND (s.signed_at IS NOT NULL OR s.expires_at>?) AND "+recipient+"))").bind(id,account,now,account).first();
   if(!row)return reply({error:'Document unavailable.'},404);
   if(await signatureDigest(row.document_name,row.document_body)!==row.document_sha256)return reply({error:'Document integrity check failed.'},503);
   return reply({signature:decorate(row,now)});
  }
  const result=workspace!==null
   ?await db.prepare("SELECT "+fields+" FROM signature_requests s WHERE s.workspace_id=? AND "+manager+" ORDER BY s.created_at DESC,s.id LIMIT 201").bind(workspace,account).all()
   :await db.prepare("SELECT "+fields+",w.name AS workspace_name FROM signature_requests s JOIN workspaces w ON w.id=s.workspace_id WHERE s.revoked_at IS NULL AND (s.signed_at IS NOT NULL OR s.expires_at>?) AND "+recipient+" ORDER BY s.created_at DESC,s.id LIMIT 201").bind(now,account).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Lookup failed');
  return reply({signatures:result.results.slice(0,200).map(row=>decorate(row,now)),truncated:result.results.length>200});
 }catch{return reply({error:'Signing service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now,params}=c,action=params.get('action'),data=await readBody(request);
  if(!data||typeof data!=='object'||Array.isArray(data))return reply({error:'Invalid request.'},400);
  if(action==='create'){
   const workspace=params.get('workspace'),documentId=data.documentId,email=typeof data.email==='string'?data.email.trim().toLowerCase():'',expectedRevision=data.revision;
   if(!validId(workspace)||!validId(documentId)||!validEmail(email)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1)return reply({error:'Invalid signing request.'},400);
   const doc=await readDocument(db,account,workspace,'contracts');
   if(!doc||doc.revision!==expectedRevision)return reply({error:'Saved document unavailable or changed.'},409);
   const records=JSON.parse(doc.payload).documents;
   const source=Array.isArray(records)?records.find(r=>r.id===documentId):null;
   if(!source)return reply({error:'Saved document unavailable.'},409);
   const digest=await signatureDigest(source.name,source.body),id=crypto.randomUUID(),expires=now+7*86400;
   const result=await db.prepare("INSERT INTO signature_requests(id,workspace_id,created_by,source_document_id,document_name,document_body,document_sha256,recipient_email,created_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role IN ('owner','admin')) AND EXISTS (SELECT 1 FROM workspace_documents d WHERE d.workspace_id=? AND d.document_key='contracts' AND d.revision=?) AND (SELECT count(*) FROM signature_requests WHERE workspace_id=? AND created_at>?)<25 AND NOT EXISTS (SELECT 1 FROM signature_requests WHERE workspace_id=? AND source_document_id=? AND recipient_email=? COLLATE NOCASE AND document_sha256=? AND revoked_at IS NULL AND signed_at IS NULL AND expires_at>?)").bind(id,workspace,account,documentId,source.name,source.body,digest,email,now,expires,workspace,account,workspace,expectedRevision,workspace,now-86400,workspace,documentId,email,digest,now).run();
   return result.meta?.changes===1?reply({id,expires_at:expires,document_sha256:digest},201):reply({error:'Request unavailable, duplicate, changed or daily limit reached.'},409);
  }
  if(action==='sign'){
   const id=params.get('id'),name=typeof data.name==='string'?data.name.trim():'',digest=data.document_sha256;
   if(!validId(id)||!name||name.length>160||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest)||data.consent!==true||data.consentVersion!==signatureConsentVersion)return reply({error:'Explicit consent, name and document fingerprint required.'},400);
   const row=await db.prepare("SELECT s.document_name,s.document_body,s.document_sha256 FROM signature_requests s WHERE s.id=? AND s.signed_at IS NULL AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>? AND "+recipient).bind(id,now,now,account).first();
   if(!row||row.document_sha256!==digest||await signatureDigest(row.document_name,row.document_body)!==digest)return reply({error:'Signing request unavailable or changed.'},409);
   const result=await db.prepare("UPDATE signature_requests AS s SET signed_at=?,signed_by=?,signer_name=?,consent_version=? WHERE s.id=? AND s.document_sha256=? AND s.signed_at IS NULL AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>? AND "+recipient).bind(now,account,name,signatureConsentVersion,id,digest,now,now,account).run();
   return result.meta?.changes===1?reply({signed:true,signed_at:now}):reply({error:'Signing request unavailable.'},409);
  }
  return reply({error:'Invalid action.'},400);
 }catch{return reply({error:'Signing service unavailable.'},503);}
}
export async function onRequestDelete({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now,params}=c,id=params.get('id'),workspace=params.get('workspace');
  if(!validId(id)||!validId(workspace))return reply({error:'Invalid request.'},400);
  const result=await db.prepare("UPDATE signature_requests AS s SET revoked_at=? WHERE s.id=? AND s.workspace_id=? AND s.signed_at IS NULL AND s.revoked_at IS NULL AND "+manager).bind(now,id,workspace,account).run();
  return result.meta?.changes===1?reply({revoked:true}):reply({error:'Request unavailable.'},409);
 }catch{return reply({error:'Signing service unavailable.'},503);}
}
