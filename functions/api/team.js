import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const workspace=new URL(request.url).searchParams.get('workspace');
  if(!workspace||workspace.length>128)return reply({error:'Invalid workspace.'},400);
  // Keep authorization in the same query as data retrieval, including after membership changes.
  const result=await env.DB.prepare("SELECT m.account_id AS id,a.email,m.role FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=? AND EXISTS (SELECT 1 FROM memberships caller WHERE caller.workspace_id=m.workspace_id AND caller.account_id=? AND caller.role='owner') ORDER BY m.role,a.email LIMIT 201").bind(workspace,account).all();
  if(!result.success||!Array.isArray(result.results))return reply({error:'Team service unavailable.'},503);
  if(!result.results.length)return reply({error:'Team unavailable.'},404);
  return reply({members:result.results.slice(0,200).map(({id,email,role})=>({id,email,role})),truncated:result.results.length>200});
 }catch{return reply({error:'Team service unavailable.'},503);}
}

export async function onRequestPatch(context){return changeTeam(context,false);}
export async function onRequestDelete(context){return changeTeam(context,true);}
async function changeTeam({request,env},remove){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams,workspace=params.get('workspace'),target=params.get('account'),expected=params.get('expectedRole'),role=params.get('role');
  if(!workspace||workspace.length>128||!target||target.length>128||target===account||!['admin','member'].includes(expected)||(!remove&&(!['admin','member'].includes(role)||role===expected)))return reply({error:'Invalid team change.'},400);
  // Owner memberships cannot be changed or removed. Authorization and expected role
  // are checked atomically with the mutation to reject stale or unauthorized requests.
  const clause=" WHERE workspace_id=? AND account_id=? AND role=? AND role IN ('admin','member') AND EXISTS (SELECT 1 FROM memberships caller WHERE caller.workspace_id=? AND caller.account_id=? AND caller.role='owner')";
  const result=remove?await env.DB.prepare('DELETE FROM memberships'+clause).bind(workspace,target,expected,workspace,account).run():await env.DB.prepare('UPDATE memberships SET role=?'+clause).bind(role,workspace,target,expected,workspace,account).run();
  if(!result.success&&result.success!==undefined)return reply({error:'Team service unavailable.'},503);
  if(result.meta?.changes!==1)return reply({error:'Team member unavailable or role changed.'},409);
  return reply({updated:true});
 }catch{return reply({error:'Team service unavailable.'},503);}
}
