import {authenticatedAccount} from '../../server-preparation/sessions.js';
function reply(body,status=200){
 return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const result=await env.DB.prepare("SELECT w.id,w.name,m.role FROM memberships m JOIN workspaces w ON w.id=m.workspace_id WHERE m.account_id=? ORDER BY w.name,w.id").bind(account).all();
  if(!result.success||!Array.isArray(result.results))return reply({error:'Workspace service unavailable.'},503);
  return reply({workspaces:result.results.map(({id,name,role})=>({id,name,role}))});
 }catch{return reply({error:'Workspace service unavailable.'},503);}
}
