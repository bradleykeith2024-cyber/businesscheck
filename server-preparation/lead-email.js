import {leadFollowUpDueAt,leadFollowUpDraft} from '../lead-followups.js';
export const leadFollowUpMaxAge=14*86400;
// This check is also required immediately before delivery, after an atomic database claim.
export function eligibleLeadEmail(row,now){
 if(!row||!Number.isSafeInteger(now)||!['contacted','quoted'].includes(row.status)||row.preferred_contact!=='email')return false;
 if(typeof row.email!=='string'||row.email.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(row.email))return false;
 if(row.workspace_enabled!==1||row.page_enabled!==1||row.withdrawn_at!==null)return false;
 if(!Number.isSafeInteger(row.created_at)||row.created_at<0||row.created_at>now||now-row.created_at>leadFollowUpMaxAge)return false;
 if(!Number.isSafeInteger(row.consent_at)||row.consent_at<row.created_at||row.consent_at>now||row.updated_at<row.created_at)return false;
 const due=leadFollowUpDueAt(row);
 return due!==null&&due<=now;
}
export function leadEmailPayload(row,now,from){
 if(!eligibleLeadEmail(row,now))throw Error('Lead not eligible');
 if(typeof from!=='string'||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from))throw Error('Invalid sender');
 const business=String(row.business_name??'').replace(/[\r\n]+/g,' ').trim().slice(0,120);
 if(!business)throw Error('Missing business name');
 // A verified withdrawal URL must be supplied by the server; no customer data in the URL.
 const unsubscribe=new URL(row.withdrawal_url);
 if(unsubscribe.protocol!=='https:'||unsubscribe.username||unsubscribe.password)throw Error('Missing secure withdrawal link');
 return {from,to:[row.email],subject:'Following up on your service request — '+business,text:leadFollowUpDraft(row)+'\n\nBusiness: '+business+'\nStop automatic follow-ups: '+unsubscribe.href};
}
