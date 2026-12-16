import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {restrictionStatus} from '../../server-preparation/restrictions.js';
import {resolveEntitlement} from '../../server-preparation/entitlements.js';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const planKeys=['free','professional','business','business_plus','enterprise'];
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Membership service unavailable.'},503);
 try{
  const now=Math.floor(Date.now()/1000);
  const account=await authenticatedAccount(env.DB,request,now);
  if(!account)return reply({error:'Unauthorized.'},401);
  const workspace=new URL(request.url).searchParams.get('workspace');
  if(!workspace||workspace.length>128)return reply({error:'Invalid workspace.'},400);
  const membership=await env.DB.prepare("SELECT role FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner'").bind(workspace,account).first();
  if(membership?.role!=='owner')return reply({error:'Not found.'},404);
  const period=new Date(now*1000).toISOString().slice(0,7);
  const guard="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')";
  const [billing,usage,restrictions,seatCount]=await env.DB.batch([
   env.DB.prepare("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account),
   env.DB.prepare("SELECT ai_requests,search_requests FROM usage_periods WHERE workspace_id=? AND period_key=? AND "+guard).bind(workspace,period,workspace,account),
   env.DB.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(account),
   env.DB.prepare("SELECT COUNT(*) AS total FROM memberships WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account)
  ]);
  if(![billing,usage,restrictions,seatCount].every(r=>r.success&&Array.isArray(r.results)))throw Error('Membership query failed');
  const restriction=restrictionStatus(restrictions.results,now);
  if(restriction.blocked)return reply({error:'Unauthorized.'},401);
  if(!seatCount.results[0]?.total)return reply({error:'Not found.'},404);
  const record=billing.results[0]??{plan_key:'free',status:'free',period_end:null};
  const used=usage.results[0]??{ai_requests:0,search_requests:0};
  let entitlement=null;
  try{
   const policy=JSON.parse(env.CUSTOMER_AI_POLICY||'null');
   if(policy?.plans)entitlement=resolveEntitlement({billing:record,restriction,plans:policy.plans,now});
  }catch{/* No invented allowances when policy is unavailable. */}
  const paid=record.status==='active'&&Number.isSafeInteger(record.period_end)&&record.period_end>now&&!restriction.paidBlocked;
  const effectivePlan=paid&&planKeys.includes(record.plan_key)?record.plan_key:'free';
  return reply({plan:effectivePlan,billingStatus:['active','free','cancelled','past_due'].includes(record.status)?record.status:'review_required',paidThrough:paid?record.period_end:null,teamSeats:seatCount.results[0].total,period,usage:{ai:used.ai_requests,search:used.search_requests},allowances:entitlement?.allowed&&entitlement.plan===effectivePlan?{ai:entitlement.ai,search:entitlement.search}:null,paidRestricted:restriction.paidBlocked,checkoutAvailable:false,portalAvailable:false,tipsAvailable:false});
 }catch{return reply({error:'Membership service unavailable.'},503);}
}
