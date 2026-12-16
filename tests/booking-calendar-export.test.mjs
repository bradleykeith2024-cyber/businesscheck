import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBookingCalendar,googleBookingCalendarLink,foldCalendarLine,calendarText} from '../booking-calendar-export.js';
const booking={id:'booking-1',status:'confirmed',revision:2,starts_at:Date.parse('2026-12-21T15:00:00Z')/1000,ends_at:Date.parse('2026-12-21T16:00:00Z')/1000,service:'Consultation',name:'Private customer',phone:'5551234567',email:'private@example.test',details:'Private notes'};
test('calendar export has stable event IDs, UTC instants and no customer contact details',()=>{
 const output=buildBookingCalendar([booking,booking],{now:booking.starts_at-3600});
 assert.match(output,/DTSTART:20261221T150000Z\r\n/);
 assert.match(output,/DTEND:20261221T160000Z\r\n/);
 assert.match(output,/UID:booking-1@booking.businesscheck.pages.dev/);
 assert.equal(output.match(/BEGIN:VEVENT/g).length,1);
 assert.match(output,/SEQUENCE:1/);
 assert.doesNotMatch(output,/Private customer|5551234567|private@example.test|Private notes|Consultation/);
});
test('optional service title is escaped against injected calendar properties',()=>{
 const value='Repair, test; check\\note\r\nATTENDEE:attacker@example.test';
 const output=buildBookingCalendar([{...booking,service:value}],{includeService:true});
 assert.match(output,/SUMMARY:Appointment: Repair\\, test\\; check/);
 assert.ok(!output.includes('\r\nATTENDEE:'));
 assert.equal(calendarText('a,b;c\\d\ne'),'a\\,b\\;c\\\\d\\ne');
});
test('folded lines are bounded by 75 UTF-8 bytes and preserve Unicode',()=>{
 const line='SUMMARY:'+'😀'.repeat(80),folded=foldCalendarLine(line);
 assert.ok(folded.split('\r\n').every(s=>new TextEncoder().encode(s).length<=75));
 assert.equal(folded.replace(/\r\n /g,''),line);
});
test('Google Calendar links include accurate dates, no private contact details and an optional service title',()=>{
 const url=new URL(googleBookingCalendarLink(booking));
 assert.equal(url.origin,'https://calendar.google.com');
 assert.equal(url.searchParams.get('dates'),'20261221T150000Z/20261221T160000Z');
 assert.equal(url.searchParams.get('text'),'BusinessCheck appointment');
 assert.equal(new URL(googleBookingCalendarLink(booking,{includeService:true})).searchParams.get('text'),'Appointment: Consultation');
 assert.doesNotMatch(url.href,/Private|5551234567|private%40/);
});
test('pending, cancelled and invalid bookings cannot be exported',()=>{
 for(const status of ['pending','cancelled','declined','completed'])assert.throws(()=>buildBookingCalendar([{...booking,status}]));
 assert.throws(()=>googleBookingCalendarLink({...booking,id:'invalid\r\nUID:injected'}));
 assert.throws(()=>buildBookingCalendar([{...booking,ends_at:booking.starts_at}]));
});
