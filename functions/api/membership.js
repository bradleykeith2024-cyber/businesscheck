import {configuredTeamSeatLimits} from '../../server-preparation/seat-limits.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {restrictionStatus} from '../../server-preparation/restrictions.js';
import {resolveEntitlement} from '../../server-preparation/entitlements.js';
import {configuredCustomerAIPolicy} from '../../server-preparation/customer-ai-policy.js';
import {liveBillingAccess,liveOwnedCustomer} from '../../server-preparation/live-billing-access.js';
import {liveCheckoutContext,availableLiveCheckoutPlans} from '../../server-preparation/live-checkout-context.js';
import {livePortalConfigured} from '../../server-preparation/stripe-live-portal.js';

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
  const utc=new Date(now*1000),period=utc.toISOString().slice(0,7);
  const usageResetAt=Math.floor(Date.UTC(utc.getUTCFullYear(),utc.getUTCMonth()+1,1)/1000);
  const guard="EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')";
  const [billing,usage,restrictions,seatCount,pendingCount]=await env.DB.batch([
   env.DB.prepare("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account),
   env.DB.prepare("SELECT ai_requests,search_requests FROM usage_periods WHERE workspace_id=? AND period_key=? AND "+guard).bind(workspace,period,workspace,account),
   env.DB.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(account),
   env.DB.prepare("SELECT COUNT(*) AS total FROM memberships WHERE workspace_id=? AND "+guard).bind(workspace,workspace,account),
   env.DB.prepare("SELECT COUNT(*) AS total FROM team_invitations WHERE workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? AND "+guard).bind(workspace,now,workspace,account)
  ]);
  if(![billing,usage,restrictions,seatCount,pendingCount].every(r=>r.success&&Array.isArray(r.results)))throw Error('Membership query failed');
  const restriction=restrictionStatus(restrictions.results,now);
  if(restriction.blocked)return reply({error:'Unauthorized.'},401);
  if(!seatCount.results[0]?.total)return reply({error:'Not found.'},404);
  const record=billing.results[0]??{plan_key:'free',status:'free',period_end:null};
  const used=usage.results[0]??{ai_requests:0,search_requests:0};
  const policy=configuredCustomerAIPolicy(env.CUSTOMER_AI_POLICY);
  const entitlement=policy?resolveEntitlement({billing:record,restriction,plans:policy.plans,now}):null;
  const paid=record.status==='active'&&Number.isSafeInteger(record.period_end)&&record.period_end>now&&!restriction.paidBlocked;
  const effectivePlan=paid&&planKeys.includes(record.plan_key)?record.plan_key:'free';
  const teamSeats=seatCount.results[0].total,pending=pendingCount.results[0]?.total;
  if(!Number.isSafeInteger(teamSeats)||teamSeats<1||!Number.isSafeInteger(pending)||pending<0)throw Error('Invalid team counts');
  const enforced=env.CUSTOMER_TEAM_PLAN_REQUIRED==='true',limits=enforced?configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS):null;
  const limit=limits&&Object.hasOwn(limits,effectivePlan)?limits[effectivePlan]:null;
  const teamCapacity={pending,limit,remaining:limit===null?null:Math.max(0,limit-teamSeats-pending),state:!enforced?'not_enforced':!limits?'unconfigured':limit===null?'plan_not_eligible':'limited'};
  const allowances=entitlement?.allowed&&entitlement.plan===effectivePlan?{ai:entitlement.ai,search:entitlement.search}:null;
  const remaining=allowances?{ai:Math.max(0,allowances.ai-used.ai_requests),search:Math.max(0,allowances.search-used.search_requests)}:null;
  // Independent flags and a local ownership check expose controls, not
  // provider identifiers or claims that a Stripe action has succeeded.
  let portalAvailable=false,refundAvailable=false,checkoutPlans=[];
  const taxMode=env.LIVE_TAX_MODE==='stripe_automatic_exclusive'?'stripe_automatic_exclusive':'reviewed_no_collection';
  try{const cfg=await liveCheckoutContext(env,request,{taxMode,now});if(cfg)checkoutPlans=await availableLiveCheckoutPlans(cfg,{account,workspace,now});}catch{checkoutPlans=[];}
  try{
   if(livePortalConfigured(env)&&await liveBillingAccess(env,request,'LIVE_PORTAL_ENABLED'))portalAvailable=!!await liveOwnedCustomer(env.DB,{account,workspace,now});
  }catch{portalAvailable=false;}
  // A portal ownership/configuration failure must not hide refund access.
  try{refundAvailable=!!await liveBillingAccess(env,request,'LIVE_REFUND_REQUESTS_ENABLED');}catch{refundAvailable=false;}
  return reply({plan:effectivePlan,billingStatus:['active','free','cancelled','past_due'].includes(record.status)?record.status:'review_required',paidThrough:paid?record.period_end:null,teamSeats,teamCapacity,period,usageResetAt,aiServiceEnabled:env.CUSTOMER_AI_ENABLED!=='true'?false:policy?true:null,usage:{ai:used.ai_requests,search:used.search_requests},allowances,remaining,paidRestricted:restriction.paidBlocked,checkoutAvailable:checkoutPlans.length>0,checkoutPlans,...(taxMode==='stripe_automatic_exclusive'&&checkoutPlans.length?{checkoutAddressRequired:true}:{}),portalAvailable,refundAvailable,tipsAvailable:false});
 }catch{return reply({error:'Membership service unavailable.'},503);}
}
