import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingLocalToEpoch,bookingDayKey,bookingRangeLabel} from '../booking-calendar-time.js';
test('appointment input uses business timezone rather than browser timezone',()=>{
 assert.equal(bookingLocalToEpoch('2026-12-21T10:00','America/New_York'),Date.parse('2026-12-21T15:00:00Z')/1000);
 assert.equal(bookingLocalToEpoch('2026-07-21T10:00','America/New_York'),Date.parse('2026-07-21T14:00:00Z')/1000);
 assert.equal(bookingLocalToEpoch('2026-12-21T10:00','Asia/Kolkata'),Date.parse('2026-12-21T04:30:00Z')/1000);
});
test('invalid dates, spring gaps and repeated fall times are rejected',()=>{
 assert.throws(()=>bookingLocalToEpoch('2026-02-30T10:00','UTC'));
 assert.throws(()=>bookingLocalToEpoch('2026-03-08T02:30','America/New_York'),/does not exist/);
 assert.throws(()=>bookingLocalToEpoch('2026-11-01T01:30','America/New_York'),/occurs twice/);
});
test('calendar grouping follows local business dates',()=>{
 const start=Date.parse('2026-12-21T02:00:00Z')/1000;
 assert.equal(bookingDayKey(start,'America/New_York'),'2026-12-20');
 assert.equal(bookingDayKey(start,'UTC'),'2026-12-21');
 assert.match(bookingRangeLabel(start,start+3600,'America/New_York'),/EST/);
});
