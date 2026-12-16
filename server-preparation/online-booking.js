import {validateWebsiteLead} from './website-leads.js';
export const bookingStates=Object.freeze(['pending','confirmed','declined','cancelled','completed']);
export function validTimeZone(value){
 if(typeof value!=='string'||value.length>80||!value)return false;
 try{new Intl.DateTimeFormat('en-US',{timeZone:value});return true;}catch{return false;}
}
export function validateBookingSettings(data){
 if(!data||typeof data.enabled!=='boolean'||!validTimeZone(data.timezone))throw Error('Invalid booking settings.');
 return {enabled:data.enabled,timezone:data.timezone};
}
export function validateBookingSlot(data,now){
 if(!data||!Number.isSafeInteger(data.startsAt)||!Number.isSafeInteger(data.endsAt)||data.startsAt<now+900||data.startsAt>now+180*86400||data.endsAt-data.startsAt<900||data.endsAt-data.startsAt>28800||typeof data.service!=='string'||!data.service.trim()||data.service.length>120)throw Error('Invalid appointment slot.');
 return {startsAt:data.startsAt,endsAt:data.endsAt,service:data.service.trim()};
}
export function validateBookingRequest(data){
 if(!data||typeof data.slotId!=='string'||!/^[a-zA-Z0-9-]{1,128}$/.test(data.slotId)||typeof data.details!=='string'||data.details.length>1000)throw Error('Invalid booking request.');
 const contact=validateWebsiteLead({...data,serviceRequest:'Appointment request'});
 return {slotId:data.slotId,name:contact.name,phone:contact.phone,email:contact.email,preferredContact:contact.preferredContact,details:data.details.trim()};
}
export function canTransitionBooking(from,to,startsAt,endsAt,now){
 if(from==='pending')return to==='declined'||(to==='confirmed'&&startsAt>now);
 if(from==='confirmed')return to==='cancelled'||(to==='completed'&&endsAt<=now);
 return false;
}
