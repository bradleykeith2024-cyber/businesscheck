// Shared structural guard for the CRM editor and its write endpoints.
// Unknown metadata is preserved; never discard or repair stored records silently.
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const id=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const optionalStrings=(value,keys)=>keys.every(key=>!Object.hasOwn(value,key)||typeof value[key]==='string');
export function validCustomerPayload(payload){
 if(!object(payload)||!Array.isArray(payload.records)||payload.records.length>500)return false;
 const seen=new Set();
 for(const record of payload.records){
  if(!object(record)||!id(record.id)||seen.has(record.id)||typeof record.name!=='string'||!record.name.trim()||
   !optionalStrings(record,['email','phone','service','notes','status','lastService','nextService','followUp','createdAt','updatedAt','sourceLeadId','sourceBookingId']))return false;
  seen.add(record.id);
  if(Object.hasOwn(record,'communications')&&(!Array.isArray(record.communications)||record.communications.length>30||
   !record.communications.every(entry=>object(entry)&&optionalStrings(entry,['date','channel','note']))))return false;
 }
 return true;
}
