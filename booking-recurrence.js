import {bookingLocalToEpoch} from './booking-calendar-time.js';
export function recurringBookingSlots({start,timezone,duration,service,weeks,weekdays}){
 if(typeof start!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)||!Number.isInteger(weeks)||weeks<1||weeks>12||!Number.isInteger(duration)||duration<15||duration>480||!Array.isArray(weekdays)||!weekdays.length||weekdays.some(d=>!Number.isInteger(d)||d<0||d>6)||typeof service!=='string'||!service.trim()||service.length>120)throw Error('Invalid recurring availability.');
 const base=Date.parse(start.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(base)||new Date(base).toISOString().slice(0,10)!==start.slice(0,10))throw Error('Invalid starting date.');
 const slots=[],skipped=[],days=new Set(weekdays);
 for(let i=0;i<weeks*7;i++){
  const date=new Date(base+i*86400000);if(!days.has(date.getUTCDay()))continue;
  const local=date.toISOString().slice(0,10)+start.slice(10);
  try{const startsAt=bookingLocalToEpoch(local,timezone);slots.push({startsAt,endsAt:startsAt+duration*60,service:service.trim()});}
  catch(error){skipped.push({local,reason:error.message});}
 }
 return {slots,skipped};
}
