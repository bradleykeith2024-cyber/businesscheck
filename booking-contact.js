import {bookingRangeLabel} from './booking-calendar-time.js';
export function bookingContactTasks(request,now){
 if(!request||!Number.isSafeInteger(now)||!Number.isSafeInteger(request.starts_at))return [];
 const tasks=[];
 if(request.status==='confirmed'&&request.starts_at>now){
  tasks.push({kind:'confirmation',recorded:request.confirmation_recorded_at??null});
  if(request.starts_at-now<=86400)tasks.push({kind:'reminder',recorded:request.reminder_recorded_at??null});
 }
 if(request.status==='declined')tasks.push({kind:'decline',recorded:request.decline_recorded_at??null});
 if(request.status==='cancelled')tasks.push({kind:'cancellation',recorded:request.cancellation_recorded_at??null});
 return tasks;
}
export function bookingContactDraft(request,kind,timezone,now){
 if(!bookingContactTasks(request,now).some(task=>task.kind===kind))throw Error('Message is not appropriate for this appointment.');
 const name=String(request.name??'').trim().replace(/\s+/g,' ').slice(0,120)||'there';
 const service=String(request.service??'appointment').trim().replace(/\s+/g,' ').slice(0,120)||'appointment';
 const date=bookingRangeLabel(request.starts_at,request.ends_at,timezone);
 const greeting='Hi '+name+', ';
 if(kind==='confirmation')return greeting+'your '+service+' appointment is confirmed for '+date+'. Please let us know if you have any questions or need to make a change.';
 if(kind==='reminder')return greeting+'this is a reminder about your upcoming '+service+' appointment on '+date+'. Please contact us if you need to make a change.';
 if(kind==='decline')return greeting+'we are unable to accept your '+service+' appointment request for '+date+'. Please contact us if you would like to discuss another time.';
 return greeting+'your '+service+' appointment for '+date+' has been cancelled. Please contact us if you would like to discuss rescheduling.';
}
