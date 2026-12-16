import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingSyncState,syncBookingBatch} from '../server-preparation/booking-crm-sync.js';
const now='2026-12-16T12:00:00.000Z',makeId=()=> 'new-customer';
const booking={id:'booking-1',name:'Sam',phone:'6065550123',email:'sam@example.test',service:'Consultation',status:'confirmed'};
const enabled={records:[],bookingCrmSync:{enabled:true,seen:[]}};
test('booking sync requires independent opt-in',()=>{
 const p={records:[],websiteLeadSync:{enabled:true,seen:[]}};
 assert.equal(bookingSyncState(p).enabled,false);assert.equal(syncBookingBatch(p,[booking],now,makeId).added,0);
});
test('only confirmed bookings create prospective records with source reference',()=>{
 const result=syncBookingBatch(enabled,[{...booking,id:'pending-1',status:'pending'},booking],now,makeId);
 assert.equal(result.added,1);assert.equal(result.payload.records[0].sourceBookingId,booking.id);assert.equal(result.payload.records[0].status,'prospective');assert.equal(result.payload.records[0].nextService,'');assert.equal(result.payload.records[0].sourceLeadId,undefined);assert.equal(enabled.records.length,0);
});
test('existing contact details and removed customer records are preserved',()=>{
 const record={id:'existing',name:'Original',phone:'+16065550123',notes:'Preserve'};
 const result=syncBookingBatch({...enabled,records:[record]},[booking],now,makeId);
 assert.equal(result.matched,1);assert.deepEqual(result.payload.records,[record]);
 const removed={...result.payload,records:[]};assert.equal(syncBookingBatch(removed,[booking],now,makeId).added,0);
});
test('capacity stops sync without marking unimported appointments as seen',()=>{
 const result=syncBookingBatch({...enabled,records:Array.from({length:500},(_,i)=>({id:String(i)}))},[booking],now,makeId);
 assert.equal(result.paused,true);assert.deepEqual(result.payload.bookingCrmSync.seen,[]);
});
