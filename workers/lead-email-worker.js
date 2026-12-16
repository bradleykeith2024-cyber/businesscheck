import {eligibleLeadEmail,leadEmailPayload,leadFollowUpMaxAge} from '../server-preparation/lead-email.js';
import {withdrawalConfigured,leadWithdrawalUrl} from '../server-preparation/lead-email-withdrawal.js';
import {followUpDelays} from '../lead-followups.js';

export function leadEmailConfigured(env){
 if(env.LEAD_EMAIL_ENABLED!=='true'||env.WEBSITE_LEADS_ENABLED!=='true'||!withdrawalConfigured(env)||typeof env.RESEND_API_KEY!=='string'||!env.RESEND_API_KEY.trim()||typeof env.LEAD_EMAIL_FROM!=='string'||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env.LEAD_EMAIL_FROM))return false;
 const cap=Number(env.LEAD_EMAIL_DAILY_LIMIT??0);
 if(!Number.isSafeInteger(cap)||cap<1||cap>1000)return false;
 try{const u=new URL(env.LEAD_EMAIL_PUBLIC_ORIGIN);return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash;}catch{return false;}
}
const fields="l.id,l.workspace_id,l.revision,l.status,l.name,l.email,l.preferred_contact,l.created_at,l.updated_at,c.consent_at,c.withdrawn_at,e.enabled AS workspace_enabled,p.enabled AS page_enabled,p.business_name,p.slug,p.phone AS business_phone";
const candidate="FROM website_leads l JOIN lead_email_permissions c ON c.lead_id=l.id JOIN lead_email_settings e ON e.workspace_id=l.workspace_id JOIN website_lead_pages p ON p.workspace_id=l.workspace_id WHERE e.enabled=1 AND p.enabled=1 AND c.withdrawn_at IS NULL AND c.consent_at>=l.created_at AND c.consent_at<=? AND l.created_at BETWEEN ? AND ? AND l.updated_at>=l.created_at AND l.preferred_contact='email' AND length(l.email)>0 AND ((l.status='contacted' AND l.updated_at<=?) OR (l.status='quoted' AND l.updated_at<=?))";
const neverAttempted=" AND NOT EXISTS(SELECT 1 FROM lead_email_attempts a WHERE a.lead_id=l.id)";
const times=now=>[now,now-leadFollowUpMaxAge,now,now-followUpDelays.contacted,now-followUpDelays.quoted];
export async function deliverLeadEmail(env,row,now,fetcher=fetch){
 if(!leadEmailConfigured(env))throw Error('Follow-up sending disabled');
 const payload=leadEmailPayload({...row,withdrawal_url:await leadWithdrawalUrl(env,row.id)},now,env.LEAD_EMAIL_FROM);
 if(!/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(row.slug??''))throw Error('Invalid business contact page');
 payload.text+='\nContact the business directly: '+new URL('/quote/'+row.slug,env.LEAD_EMAIL_PUBLIC_ORIGIN).href;
 if(/^\+[1-9]\d{6,14}$/.test(row.business_phone??''))payload.text+='\nBusiness phone: '+row.business_phone;
 try{
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'businesscheck/lead-followup/'+row.id},body:JSON.stringify(payload)});
  if(!response.ok)return {state:response.status>=500||[408,409].includes(response.status)?'uncertain':'failed'};
  const data=await response.json();
  return typeof data.id==='string'&&data.id.length>0&&data.id.length<=128?{state:'accepted',providerId:data.id}:{state:'uncertain'};
 }catch{return {state:'uncertain'};}
}
export async function processLeadEmails(env,{clock=()=>Math.floor(Date.now()/1000),fetcher=fetch}={}){
 if(!env.DB||!leadEmailConfigured(env))return {attempted:0};
 const db=env.DB,cap=Number(env.LEAD_EMAIL_DAILY_LIMIT),start=clock();
 const expired=await db.prepare("UPDATE lead_email_attempts SET state='uncertain',finished_at=? WHERE state='sending' AND attempted_at<?").bind(start,start-900).run();
 if(!expired.success)throw Error('Recovery failed');
 const rows=await db.prepare("SELECT "+fields+" "+candidate+neverAttempted+" ORDER BY l.updated_at,l.id LIMIT 10").bind(...times(start)).all();
 if(!rows.success||!Array.isArray(rows.results))throw Error('Candidate lookup failed');
 let attempted=0;
 for(const row of rows.results){
  const now=clock();
  if(!eligibleLeadEmail(row,now))continue;
  const claim=await db.prepare("INSERT INTO lead_email_attempts(lead_id,lead_revision,lead_status,state,attempted_at) SELECT l.id,l.revision,l.status,'sending',? "+candidate+neverAttempted+" AND l.id=? AND l.revision=? AND (SELECT COUNT(*) FROM lead_email_attempts WHERE attempted_at>=?)<? ON CONFLICT(lead_id) DO NOTHING").bind(now,...times(now),row.id,row.revision,now-86400,cap).run();
  if(!claim.success)throw Error('Claim failed');
  if(claim.meta?.changes!==1)continue;
  attempted++;
  let outcome={state:'skipped'};
  try{
   const current=clock();
   const fresh=await db.prepare("SELECT "+fields+" "+candidate+" AND l.id=? AND l.revision=? AND EXISTS(SELECT 1 FROM lead_email_attempts a WHERE a.lead_id=l.id AND a.lead_revision=l.revision AND a.state='sending')").bind(...times(current),row.id,row.revision).first();
   if(fresh&&eligibleLeadEmail(fresh,current))outcome=await deliverLeadEmail(env,fresh,current,fetcher);
  }catch{outcome={state:'uncertain'};}
  const saved=await db.prepare("UPDATE lead_email_attempts SET state=?,provider_id=?,finished_at=? WHERE lead_id=? AND lead_revision=? AND state='sending'").bind(outcome.state,outcome.providerId??null,clock(),row.id,row.revision).run();
  if(!saved.success)throw Error('Unable to record attempt');
 }
 return {attempted};
}
export default {scheduled(_event,env,ctx){ctx.waitUntil(processLeadEmails(env));}};
