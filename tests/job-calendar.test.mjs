import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarDays,localMonth} from '../job-calendar.js';
test('calendar handles leap and non-leap February',()=>{
 assert.equal(calendarDays('2024-02').days.length,29);
 assert.equal(calendarDays('2026-02').days.length,28);
 assert.equal(calendarDays('2026-02').offset,0);
});
test('calendar stays within a month across year boundaries',()=>{
 const c=calendarDays('2026-12');
 assert.equal(c.days.length,31);assert.equal(c.days[0],'2026-12-01');assert.equal(c.days.at(-1),'2026-12-31');
 assert.equal(calendarDays('2027-01').days[0],'2027-01-01');
 assert.equal(localMonth(new Date(2026,11,31,23,59)),'2026-12');
});
test('invalid months rejected',()=>{for(const s of ['',null,'2026-00','2026-13','2026-2'])assert.throws(()=>calendarDays(s));});
