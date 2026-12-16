import {prepareLeadCustomer} from '../lead-customer-conversion.js';
export const SYNC_LIMIT=5000;
export function syncState(payload){
 const state=payload.websiteLeadSync??{enabled:false,seen:[]};
 if(!state||typeof state.enabled!=='boolean'||!Array.isArray(state.seen)||state.seen.length>SYNC_LIMIT||state.seen.some(id=>typeof id!=='string'||id.length>128))throw Error('Invalid CRM sync state');
 return state;
}
export function syncLeadBatch(payload,leads,now,makeId){
 const state=syncState(payload);
 if(!state.enabled)return {payload,added:0,matched:0,paused:false};
 let next=payload,added=0,matched=0,paused=false;
 const seen=new Set(state.seen);
 for(const lead of leads){
  if(seen.has(lead.id))continue;
  if(seen.size>=SYNC_LIMIT){paused=true;break;}
  let result;
  try{result=prepareLeadCustomer(next,lead,{id:makeId(),now});}catch(error){if(error.message==='Workspace customer limit reached.'){paused=true;break;}throw error;}
  if(result.kind==='created'){next=result.payload;added++;}else matched++;
  seen.add(lead.id);
 }
 return {payload:{...next,websiteLeadSync:{enabled:true,seen:[...seen]}},added,matched,paused};
}
