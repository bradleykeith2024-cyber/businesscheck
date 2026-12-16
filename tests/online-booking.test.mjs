import test from 'node:test';
import assert from 'node:assert/strict';
import {validTimeZone,validateBookingSettings,validateBookingSlot,validateBookingRequest,canTransitionBooking} from '../server-preparation/online-booking.js';
const now=1800000000,slot={startsAt:now+3600,endsAt:now+7200,service:' Consultation '};
test('booking settings require explicit publishing choice and valid timezone',()=>{
 assert.equal(validTimeZone('America/New_York'),true);
 assert.equal(validTimeZone('Not/AZone'),false);
 assert.deepEqual(validateBookingSettings({enabled:false,timezone:'UTC'}),{enabled:false,timezone:'UTC'});
 assert.throws(()=>validateBookingSettings({enabled:'true',timezone:'UTC'}));
});
test('slots must be future UTC times with bounded durations and booking horizon',()=>{
 assert.deepEqual(validateBookingSlot(slot,now),{...slot,service:'Consultation'});
 for(const change of [{startsAt:now},{startsAt:now+1},{endsAt:slot.startsAt+899},{endsAt:slot.startsAt+28801},{startsAt:now+181*86400,endsAt:now+182*86400},{service:' '}])assert.throws(()=>validateBookingSlot({...slot,...change},now));
});
test('appointment requests require consent and preferred contact information',()=>{
 const request={slotId:'slot-1',name:'Sam',phone:'6065550123',email:'',preferredContact:'phone',details:'',contactConsent:true};
 assert.equal(validateBookingRequest(request).phone,'+16065550123');
 for(const change of [{contactConsent:false},{phone:''},{slotId:'a/b'},{details:'x'.repeat(1001)}])assert.throws(()=>validateBookingRequest({...request,...change}));
});
test('approval requires an upcoming slot, and completion requires the end time',()=>{
 assert.equal(canTransitionBooking('pending','confirmed',slot.startsAt,slot.endsAt,now),true);
 assert.equal(canTransitionBooking('pending','confirmed',slot.startsAt,slot.endsAt,slot.startsAt),false);
 assert.equal(canTransitionBooking('pending','declined',slot.startsAt,slot.endsAt,slot.endsAt),true);
 assert.equal(canTransitionBooking('confirmed','completed',slot.startsAt,slot.endsAt,now),false);
 assert.equal(canTransitionBooking('confirmed','completed',slot.startsAt,slot.endsAt,slot.endsAt),true);
 assert.equal(canTransitionBooking('confirmed','cancelled',slot.startsAt,slot.endsAt,now),true);
 assert.equal(canTransitionBooking('declined','confirmed',slot.startsAt,slot.endsAt,now),false);
});
