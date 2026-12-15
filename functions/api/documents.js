import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {readDocument,validDocumentKey} from '../../server-preparation/workspace-access.js';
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
