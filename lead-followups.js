// Follow-up suggestions are derived from lead status and last recorded activity.
export const followUpDelays=Object.freeze({new:0,contacted:172800,quoted:259200});
export function leadFollowUpDueAt(lead){
 if(!lead||!Object.hasOwn(followUpDelays,lead.status)||!Number.isSafeInteger(lead.updated_at)||lead.updated_at<0)return null;
 const due=lead.updated_at+followUpDelays[lead.status];
 return Number.isSafeInteger(due)?due:null;
}
export function leadFollowUpDraft(lead){
 if(!lead||!Object.hasOwn(followUpDelays,lead.status))throw Error('Lead is not eligible for follow-up.');
 const name=String(lead.name??'').trim().replace(/\s+/g,' ').slice(0,120)||'there';
 if(lead.status==='new')return 'Hi '+name+', thanks for requesting a quote. I wanted to follow up and find out a little more about what you need. Is there a convenient time to discuss your request?';
 if(lead.status==='contacted')return 'Hi '+name+', I wanted to check whether you have any questions about your recent service request. Please let me know if you would like to discuss the next steps.';
 return 'Hi '+name+', I wanted to check in about your quote. Do you have any questions, or would you like to discuss the next steps?';
}
