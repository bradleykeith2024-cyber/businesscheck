import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingContactTasks,bookingContactDraft} from '../booking-contact.js';
const now=Date.parse('2026-12-16T12:00:00Z')/1000;
const request={name:'Sam',service:'Consultation',status:'confirmed',starts_at:now+3600,ends_at:now+7200};
test('confirmed appointments produce a confirmation and a reminder within 24 hours',()=>{
 assert.deepEqual(bookingContactTasks(request,now),[{kind:'confirmation',recorded:null},{kind:'reminder',recorded:null}]);
 assert.deepEqual(bookingContactTasks({...request,starts_at:now+86401},now).map(t=>t.kind),['confirmation']);
 assert.deepEqual(bookingContactTasks({...request,starts_at:now},now),[]);
});
test('completed contact is preserved and cancelled bookings stop reminders',()=>{
 assert.equal(bookingContactTasks({...request,reminder_recorded_at:now},now)[1].recorded,now);
 for(const status of ['pending','completed'])assert.deepEqual(bookingContactTasks({...request,status},now),[]);
 assert.deepEqual(bookingContactTasks({...request,status:'cancelled'},now).map(t=>t.kind),['cancellation']);
 assert.deepEqual(bookingContactTasks({...request,status:'declined'},now).map(t=>t.kind),['decline']);
});
test('drafts reflect the booking status and business timezone without promising automatic delivery',()=>{
 assert.match(bookingContactDraft(request,'confirmation','America/New_York',now),/confirmed.*8:00 AM EST/);
 assert.match(bookingContactDraft(request,'reminder','America/New_York',now),/reminder/);
 assert.throws(()=>bookingContactDraft({...request,status:'pending'},'confirmation','UTC',now));
 assert.throws(()=>bookingContactDraft({...request,status:'cancelled'},'reminder','UTC',now));
});
