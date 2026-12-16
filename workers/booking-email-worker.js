import {bookingEmailConfigured,sendBookingEmail} from '../server-preparation/booking-email.js';
const candidate="FROM booking_requests r JOIN booking_slots s ON s.id=r.slot_id AND s.workspace_id=r.workspace_id JOIN booking_email_settings e ON e.workspace_id=r.workspace_id JOIN booking_settings b ON b.workspace_id=r.workspace_id JOIN website_lead_pages p ON p.workspace_id=r.workspace_id WHERE e.enabled=1 AND b.enabled=1 AND p.enabled=1 AND r.status='confirmed' AND r.preferred_contact='email' AND length(r.email)>0 AND s.starts_at>?";
const eligible=" AND NOT EXISTS(SELECT 1 FROM booking_contact_log l WHERE l.request_id=r.id AND l.kind=?) AND NOT EXISTS(SELECT 1 FROM booking_email_attempts a WHERE a.request_id=r.id AND a.kind=?)";
const fields="r.id,r.name,r.email,r.preferred_contact,r.status,s.starts_at,s.ends_at,s.service,b.timezone,p.business_name,p.phone AS phone_business";
export async function processBookingEmails(env,{now=Math.floor(Date.now()/1000),fetcher=fetch}={}){
 if(!env.DB||!bookingEmailConfigured(env))return {attempted:0};
 const db=env.DB;
 const cap=Number(env.BOOKING_EMAIL_DAILY_LIMIT??0);
 if(!Number.isSafeInteger(cap)||cap<1||cap>1000)return {attempted:0};
 // A crashed attempt remains uncertain and is never retried automatically.
 await db.prepare("UPDATE booking_email_attempts SET state='uncertain',finished_at=? WHERE state='sending' AND attempted_at<?").bind(now,now-900).run();
 let attempted=0;
 for(const kind of ['confirmation','reminder']){
  const window=kind==='reminder'?' AND s.starts_at<=?':'';
  const timeArgs=kind==='reminder'?[now,now+86400]:[now];
  const rows=await db.prepare("SELECT "+fields+" "+candidate+window+eligible+" ORDER BY s.starts_at,r.id LIMIT 10").bind(...timeArgs,kind,kind).all();
  if(!rows.success)throw Error('Candidate lookup failed');
  for(const row of rows.results){
   const claim=await db.prepare("INSERT INTO booking_email_attempts(request_id,kind,state,attempted_at) SELECT r.id,?,'sending',? "+candidate+window+eligible+" AND r.id=? AND (SELECT COUNT(*) FROM booking_email_attempts WHERE attempted_at>=?)<? ON CONFLICT(request_id,kind) DO NOTHING").bind(kind,now,...timeArgs,kind,kind,row.id,now-86400,cap).run();
   if(!claim.success||claim.meta?.changes!==1)continue;
   attempted++;
   let outcome={state:'skipped'};
   try{
    const fresh=await db.prepare("SELECT "+fields+" "+candidate+window+" AND r.id=? AND NOT EXISTS(SELECT 1 FROM booking_contact_log l WHERE l.request_id=r.id AND l.kind=?)").bind(...timeArgs,row.id,kind).first();
    if(fresh)outcome=await sendBookingEmail(env,fresh,kind,now,fetcher);
   }catch{outcome={state:'uncertain'};}
   await db.prepare("UPDATE booking_email_attempts SET state=?,provider_id=?,finished_at=? WHERE request_id=? AND kind=? AND state='sending'").bind(outcome.state,outcome.providerId??null,Math.floor(Date.now()/1000),row.id,kind).run();
  }
 }
 return {attempted};
}
export default {async scheduled(_event,env,ctx){ctx.waitUntil(processBookingEmails(env));}};
