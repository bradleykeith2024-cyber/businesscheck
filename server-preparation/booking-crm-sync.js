import {prepareLeadCustomer} from '../lead-customer-conversion.js';
import {SYNC_LIMIT} from './lead-crm-sync.js';
export function bookingSyncState(payload){
 const state=payload.bookingCrmSync??{enabled:false,seen:[]};
 if(!state||typeof state.enabled!=='boolean'||!Array.isArray(state.seen)||state.seen.length>SYNC_LIMIT||state.seen.some(id=>typeof id!=='string'||!id||id.length>128))throw Error('Invalid booking sync state');
 return state;
}
export function syncBookingBatch(payload,bookings,now,makeId){
 const state=bookingSyncState(payload);
 if(!state.enabled)return {payload,added:0,matched:0,paused:false};
 let next=payload,added=0,matched=0,paused=false;
 const seen=new Set(state.seen);
 for(const booking of bookings){
  if(booking.status!=='confirmed'||seen.has(booking.id))continue;
  if(seen.size>=SYNC_LIMIT){paused=true;break;}
  if(next.records.some(r=>r.sourceBookingId===booking.id)){seen.add(booking.id);matched++;continue;}
  let result;
  try{result=prepareLeadCustomer(next,{id:'booking:'+booking.id,name:booking.name,phone:booking.phone,email:booking.email,service_request:booking.service},{id:makeId(),now});}
  catch(error){if(error.message==='Workspace customer limit reached.'){paused=true;break;}throw error;}
  if(result.kind==='created'){
   const {sourceLeadId,...record}=result.record;
   next={...result.payload,records:[...next.records,{...record,sourceBookingId:booking.id}]};added++;
  }else matched++;
  seen.add(booking.id);
 }
 return {payload:{...next,bookingCrmSync:{enabled:true,seen:[...seen]}},added,matched,paused};
}
