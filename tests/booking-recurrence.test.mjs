import test from 'node:test';
import assert from 'node:assert/strict';
import {recurringBookingSlots} from '../booking-recurrence.js';
import {bookingDayKey} from '../booking-calendar-time.js';
const input={start:'2026-12-21T09:00',timezone:'America/New_York',duration:60,service:'Consultation',weeks:2,weekdays:[1,3,5]};
test('weekly availability respects selected weekdays and local times',()=>{
 const r=recurringBookingSlots(input);
 assert.equal(r.slots.length,6);assert.equal(r.skipped.length,0);
 assert.deepEqual(r.slots.map(s=>bookingDayKey(s.startsAt,input.timezone)),['2026-12-21','2026-12-23','2026-12-25','2026-12-28','2026-12-30','2027-01-01']);
 assert.equal(r.slots[0].startsAt,Date.parse('2026-12-21T14:00:00Z')/1000);
 assert.ok(r.slots.every(s=>s.endsAt-s.startsAt===3600));
});
test('recurrence preserves wall clock times across daylight saving changes',()=>{
 const r=recurringBookingSlots({...input,start:'2026-03-01T09:00',weekdays:[0]});
 assert.equal(r.slots[0].startsAt,Date.parse('2026-03-01T14:00:00Z')/1000);
 assert.equal(r.slots[1].startsAt,Date.parse('2026-03-08T13:00:00Z')/1000);
});
test('nonexistent or ambiguous local times are reported instead of silently shifted',()=>{
 for(const start of ['2026-03-08T02:30','2026-11-01T01:30']){
  const r=recurringBookingSlots({...input,start,weeks:1,weekdays:[0]});
  assert.equal(r.slots.length,0);assert.equal(r.skipped.length,1);assert.equal(r.skipped[0].local,start);
 }
});
test('recurrence is bounded and duplicate weekdays do not duplicate slots',()=>{
 assert.equal(recurringBookingSlots({...input,weekdays:[1,1]}).slots.length,2);
 for(const changes of [{weeks:13},{weeks:0},{weekdays:[]},{weekdays:[7]},{duration:0},{service:''},{start:'2026-02-30T09:00'}])assert.throws(()=>recurringBookingSlots({...input,...changes}));
});
