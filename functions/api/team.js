import {configuredTeamSeatLimits} from '../../server-preparation/seat-limits.js';
import {featureAllowed} from '../../server-preparation/feature-permissions.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
// Only fixed internal SQL expressions are used. Promotions grant private-record
// access, so require an eligible current plan and no active paid restrictions.
const teamPlans=['business','business_plus'].filter(plan=>featureAllowed({allowed:true,plan},'team'));
const promotionGuard=(workspaceExpr,targetExpr)=>`EXISTS (SELECT 1 FROM billing_accounts b WHERE b.workspace_id=${workspaceExpr} AND b.status='active' AND b.period_end>? AND b.plan_key IN (${teamPlans.map(()=>'?').join(',')}) AND (SELECT COUNT(*) FROM memberships seat WHERE seat.workspace_id=b.workspace_id)<=CASE b.plan_key WHEN 'business' THEN ? WHEN 'business_plus' THEN ? ELSE 0 END) AND NOT EXISTS (SELECT 1 FROM account_restrictions r WHERE r.account_id IN (?,${targetExpr}) AND r.kind IN ('permanent','paid_cooldown') AND r.revoked_at IS NULL AND r.starts_at<=? AND (r.ends_at IS NULL OR r.ends_at>?))`;
const promotionArgs=(limits,account,now)=>[now,...teamPlans,limits.business,limits.business_plus,account,now,now];

export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  const workspace=new URL(request.url).searchParams.get('workspace');
  if(!workspace||workspace.length>128)return reply({error:'Invalid workspace.'},400);
  // Keep authorization in the same query as data retrieval, including after membership changes.
  const enforced=env.CUSTOMER_TEAM_PLAN_REQUIRED==='true',limits=enforced?configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS):null;
  const promotion=enforced?(limits?promotionGuard('m.workspace_id','m.account_id'):'0'):'1';
  const args=enforced&&limits?promotionArgs(limits,account,now):[];
  const result=await env.DB.prepare("SELECT m.account_id AS id,a.email,m.role, CASE WHEN m.role='member' AND ("+promotion+") THEN 1 ELSE 0 END AS can_promote FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=? AND EXISTS (SELECT 1 FROM memberships caller WHERE caller.workspace_id=m.workspace_id AND caller.account_id=? AND caller.role='owner') ORDER BY m.role,a.email LIMIT 201").bind(...args,workspace,account).all();
  if(!result.success||!Array.isArray(result.results))return reply({error:'Team service unavailable.'},503);
  if(!result.results.length)return reply({error:'Team unavailable.'},404);
  return reply({members:result.results.slice(0,200).map(({id,email,role,can_promote})=>({id,email,role,canPromote:can_promote===1})),truncated:result.results.length>200});
 }catch{return reply({error:'Team service unavailable.'},503);}
}

export async function onRequestPatch(context){return changeTeam(context,false);}
export async function onRequestDelete(context){return changeTeam(context,true);}
async function changeTeam({request,env},remove){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Customer authentication is not enabled.'},503);
 try{
  const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  const params=new URL(request.url).searchParams,workspace=params.get('workspace'),target=params.get('account'),expected=params.get('expectedRole'),role=params.get('role');
  if(!workspace||workspace.length>128||!target||target.length>128||target===account||!['admin','member'].includes(expected)||(!remove&&(!['admin','member'].includes(role)||role===expected)))return reply({error:'Invalid team change.'},400);
  // Owner memberships cannot be changed or removed. Authorization and expected role
  // are checked atomically with the mutation to reject stale or unauthorized requests.
  const clause=" WHERE workspace_id=? AND account_id=? AND role=? AND role IN ('admin','member') AND EXISTS (SELECT 1 FROM memberships caller WHERE caller.workspace_id=? AND caller.account_id=? AND caller.role='owner')";
  const enforcePromotion=!remove&&role==='admin'&&env.CUSTOMER_TEAM_PLAN_REQUIRED==='true';
  const limits=enforcePromotion?configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS):null;
  if(enforcePromotion&&!limits)return reply({error:'Team capacity configuration unavailable.'},503);
  const paidClause=enforcePromotion?' AND '+promotionGuard('memberships.workspace_id','memberships.account_id'):'';
  const paidArgs=enforcePromotion?promotionArgs(limits,account,now):[];
  const result=remove?await env.DB.prepare('DELETE FROM memberships'+clause).bind(workspace,target,expected,workspace,account).run():await env.DB.prepare('UPDATE memberships SET role=?'+clause+paidClause).bind(role,workspace,target,expected,workspace,account,...paidArgs).run();
  if(!result.success&&result.success!==undefined)return reply({error:'Team service unavailable.'},503);
  if(result.meta?.changes!==1)return reply({error:enforcePromotion?'Team member unavailable, role changed, or promotion is not permitted by the current plan or account restrictions.':'Team member unavailable or role changed.'},409);
  return reply({updated:true});
 }catch{return reply({error:'Team service unavailable.'},503);}
}
