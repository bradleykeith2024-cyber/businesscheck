import {bookingContactDraft} from '../booking-contact.js';
export function bookingEmailConfigured(env){
 return env.BOOKING_EMAIL_ENABLED==='true'&&typeof env.RESEND_API_KEY==='string'&&!!env.RESEND_API_KEY.trim()&&typeof env.BOOKING_EMAIL_FROM==='string'&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env.BOOKING_EMAIL_FROM);
}
export function bookingEmailPayload(row,kind,now,from){
 if(!row||row.status!=='confirmed'||row.preferred_contact!=='email'||!(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(row.email??''))||row.starts_at<=now||!['confirmation','reminder'].includes(kind)||(kind==='reminder'&&row.starts_at-now>86400))throw Error('Not eligible');
 const business=String(row.business_name??'').replace(/[\r\n]+/g,' ').trim().slice(0,120);
 if(!business)throw Error('Missing business name');
 const draft=bookingContactDraft(row,kind,row.timezone,now);
 return {from,to:[row.email],subject:kind==='confirmation'?'Appointment confirmed — '+business:'Appointment reminder — '+business,text:draft+'\n\nBusiness: '+business+'\nFor changes, contact the business directly.'+(row.phone_business?'\nBusiness phone: '+row.phone_business:'')};
}
export async function sendBookingEmail(env,row,kind,now,fetcher=fetch){
 if(!bookingEmailConfigured(env))throw Error('Email not configured');
 const payload=bookingEmailPayload(row,kind,now,env.BOOKING_EMAIL_FROM);
 try{
  const response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'businesscheck/booking/'+row.id+'/'+kind},body:JSON.stringify(payload)});
  if(!response.ok)return {state:response.status>=500||response.status===408||response.status===409?'uncertain':'failed'};
  const data=await response.json();
  return typeof data.id==='string'&&data.id.length<=128?{state:'accepted',providerId:data.id}:{state:'uncertain'};
 }catch{return {state:'uncertain'};}
}
