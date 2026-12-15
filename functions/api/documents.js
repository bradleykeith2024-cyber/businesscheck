import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {readDocument,validDocumentKey,updateDocument} from '../../server-preparation/workspace-access.js';
function reply(body,status=200){
 return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams;
  const workspace=params.get('workspace'),key=params.get('key');
  if(!workspace||workspace.length>128||!validDocumentKey(key))return reply({error:'Invalid document request.'},400);
  const doc=await readDocument(env.DB,account,workspace,key);
  if(!doc)return reply({error:'Document unavailable.'},404);
  return reply({payload:JSON.parse(doc.payload),revision:doc.revision});
 }catch{return reply({error:'Document service unavailable.'},503);}
}

export async function onRequestPut({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams;
  const workspace=params.get('workspace'),key=params.get('key');
  if(!workspace||workspace.length>128||!validDocumentKey(key))return reply({error:'Invalid document request.'},400);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'JSON required.'},415);
  const reader=request.body?.getReader();
  if(!reader)return reply({error:'Missing body.'},400);
  const decoder=new TextDecoder();let size=0,body='';
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000100){await reader.cancel();return reply({error:'Document too large.'},413);}body+=decoder.decode(value,{stream:true});}
  body+=decoder.decode();
  let data;try{data=JSON.parse(body);}catch{return reply({error:'Invalid JSON.'},400);}
  if(!data||typeof data!=='object'||!Object.hasOwn(data,'payload')||!Number.isSafeInteger(data.revision)||data.revision<1||data.revision>=Number.MAX_SAFE_INTEGER)return reply({error:'Invalid revision or payload.'},400);
  if(new TextEncoder().encode(JSON.stringify(data.payload)).length>1000000)return reply({error:'Document too large.'},413);
  const updated=await updateDocument(env.DB,account,workspace,key,data.payload,data.revision);
  if(!updated)return reply({error:'Document unavailable or revision conflict.'},409);
  return reply({revision:data.revision+1});
 }catch{return reply({error:'Document service unavailable.'},503);}
}
