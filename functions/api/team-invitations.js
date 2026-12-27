import {configuredTeamSeatLimits} from '../../server-preparation/seat-limits.js';
import {featureAllowed} from '../../server-preparation/feature-permissions.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const validId=s=>typeof s==='string'&&s.length>0&&s.length<=128;
const validEmail=s=>typeof s==='string'&&s.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

 // This switch is deliberately off for the existing invitation-only pilot until
 // plan assignments are approved. Enterprise has no implicit team grant.
 const teamPlans=['free','professional','business','business_plus','enterprise'].filter(plan=>featureAllowed({allowed:true,plan},'team'));
 const planSlots=teamPlans.map(()=>'?').join(',');
 const activeSeats='(SELECT COUNT(*) FROM memberships member WHERE member.workspace_id=b.workspace_id)';
 const pendingSeats='(SELECT COUNT(*) FROM team_invitations pending WHERE pending.workspace_id=b.workspace_id AND pending.accepted_at IS NULL AND pending.revoked_at IS NULL AND pending.expires_at>?)';
 const seatLimit="CASE b.plan_key WHEN 'business' THEN ? WHEN 'business_plus' THEN ? ELSE 0 END";
 const paidTeam=(workspaceExpr,reservePending=false)=>`EXISTS (SELECT 1 FROM billing_accounts b WHERE b.workspace_id=${workspaceExpr} AND b.status='active' AND b.period_end>? AND b.plan_key IN (${planSlots}) AND ${activeSeats}${reservePending?'+'+pendingSeats:''}<(${seatLimit}))`;
 const noPaidRestriction=(accountsExpr)=>`NOT EXISTS (SELECT 1 FROM account_restrictions r WHERE r.account_id IN (${accountsExpr}) AND r.kind IN ('permanent','paid_cooldown') AND r.revoked_at IS NULL AND r.starts_at<=? AND (r.ends_at IS NULL OR r.ends_at>?))`;

async function context(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return {error:reply({error:'Customer authentication is not enabled.'},503)};
 const now=Math.floor(Date.now()/1000),account=await authenticatedAccount(env.DB,request,now);
 if(!account)return {error:reply({error:'Unauthorized.'},401)};
 return {db:env.DB,account,now};
}
export async function onRequestGet({request,env}){
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now}=c,workspace=new URL(request.url).searchParams.get('workspace');
  if(workspace!==null&&!validId(workspace))return reply({error:'Invalid workspace.'},400);
  const result=workspace!==null
   ?await db.prepare("SELECT i.id,i.email,i.expires_at FROM team_invitations i WHERE i.workspace_id=? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=i.workspace_id AND m.account_id=? AND m.role='owner') ORDER BY i.created_at DESC LIMIT 200").bind(workspace,now,account).all()
   :await db.prepare("SELECT i.id,w.name AS workspace_name,i.expires_at FROM team_invitations i JOIN workspaces w ON w.id=i.workspace_id JOIN accounts a ON a.email=i.email COLLATE NOCASE WHERE a.id=? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>? AND EXISTS (SELECT 1 FROM account_identities ai WHERE ai.account_id=a.id) AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=i.workspace_id AND m.account_id=i.invited_by AND m.role='owner') AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=i.workspace_id AND m.account_id=a.id) ORDER BY i.created_at DESC LIMIT 200").bind(account,now).all();
  if(!result.success||!Array.isArray(result.results))throw Error('Lookup failed');
  return reply({invitations:result.results});
 }catch{return reply({error:'Invitation service unavailable.'},503);}
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now}=c,params=new URL(request.url).searchParams,action=params.get('action');
  const requireTeamPlan=env.CUSTOMER_TEAM_PLAN_REQUIRED==='true';
  const limits=requireTeamPlan?configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS):null;
  if(requireTeamPlan&&!limits)return reply({error:'Team capacity configuration unavailable.'},503);
  if(action==='accept'){
   const id=params.get('id');if(!validId(id))return reply({error:'Invalid invitation.'},400);
   // Recheck billing and restrictions in the same write that grants membership.
   const acceptGuard=requireTeamPlan?' AND '+paidTeam('team_invitations.workspace_id')+' AND '+noPaidRestriction('team_invitations.invited_by,?'):'';
   const acceptArgs=requireTeamPlan?[now,...teamPlans,limits.business,limits.business_plus,account,now,now]:[];
   const result=await db.prepare("UPDATE team_invitations SET accepted_at=?,accepted_by=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL AND created_at<=? AND expires_at>? AND EXISTS (SELECT 1 FROM accounts a WHERE a.id=? AND a.email=team_invitations.email COLLATE NOCASE AND EXISTS (SELECT 1 FROM account_identities ai WHERE ai.account_id=a.id)) AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=team_invitations.workspace_id AND m.account_id=team_invitations.invited_by AND m.role='owner') AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=team_invitations.workspace_id AND m.account_id=?)"+acceptGuard+" RETURNING id").bind(now,account,id,now,now,account,account,...acceptArgs).all();
   // D1 may count the membership trigger's insert as an additional change. The
   // returned invitation row proves which guarded UPDATE actually succeeded.
   if(!result.success||!Array.isArray(result.results))throw Error('Acceptance result unavailable');
   if(result.results.length===0)return reply({error:'Invitation unavailable.'},409);
   if(result.results.length!==1||result.results[0].id!==id)throw Error('Unexpected acceptance result');
   return reply({accepted:true});
  }
  if(action!=='invite')return reply({error:'Invalid action.'},400);
  const workspace=params.get('workspace');
  if(!validId(workspace)||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'Invalid invitation request.'},400);
  const reader=request.body?.getReader();if(!reader)return reply({error:'Missing request.'},400);
  let bytes=0,body='';const decoder=new TextDecoder();
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2048){await reader.cancel();return reply({error:'Request too large.'},413);}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();
  let data;try{data=JSON.parse(body);}catch{return reply({error:'Invalid JSON.'},400);}
  const email=typeof data?.email==='string'?data.email.trim().toLowerCase():'';
  if(!validEmail(email))return reply({error:'Invalid email.'},400);
  const id=crypto.randomUUID(),expires=now+7*86400;
  // Check the current paid plan atomically with owner authorization and invitation creation.
  const inviteGuard=requireTeamPlan?' AND '+paidTeam('?',true)+' AND '+noPaidRestriction('?'):'';
  const inviteArgs=requireTeamPlan?[workspace,now,...teamPlans,now,limits.business,limits.business_plus,account,now,now]:[];
  const result=await db.prepare("INSERT INTO team_invitations(id,workspace_id,email,invited_by,created_at,expires_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=? AND m.account_id=? AND m.role='owner') AND NOT EXISTS (SELECT 1 FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=? AND a.email=? COLLATE NOCASE) AND NOT EXISTS (SELECT 1 FROM team_invitations i WHERE i.workspace_id=? AND i.email=? COLLATE NOCASE AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>?) AND (SELECT count(*) FROM team_invitations i WHERE i.workspace_id=? AND i.created_at>?)<50"+inviteGuard).bind(id,workspace,email,account,now,expires,workspace,account,workspace,email,workspace,email,now,workspace,now-86400,...inviteArgs).run();
  return result.meta?.changes===1?reply({id,expires_at:expires},201):reply({error:requireTeamPlan?'Invitation unavailable, eligible team plan required, capacity full, already pending, or daily limit reached.':'Invitation unavailable, already pending, or daily limit reached.'},409);
 }catch{return reply({error:'Invitation service unavailable.'},503);}
}
export async function onRequestDelete({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 try{
  const c=await context(request,env);if(c.error)return c.error;
  const {db,account,now}=c,params=new URL(request.url).searchParams,id=params.get('id'),workspace=params.get('workspace');
  if(!validId(id)||!validId(workspace))return reply({error:'Invalid invitation.'},400);
  const result=await db.prepare("UPDATE team_invitations SET revoked_at=? WHERE id=? AND workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM memberships m WHERE m.workspace_id=team_invitations.workspace_id AND m.account_id=? AND m.role='owner')").bind(now,id,workspace,account).run();
  return result.meta?.changes===1?reply({revoked:true}):reply({error:'Invitation unavailable.'},409);
 }catch{return reply({error:'Invitation service unavailable.'},503);}
}
