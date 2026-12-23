import test from 'node:test';
import assert from 'node:assert/strict';
import {filterScheduledJobs} from '../job-manager.js';

const records=[
 {title:'Exterior repair',location:'West site',scheduled_date:'2026-12-21',status:'in_progress'},
 {title:'Lawn service',location:'East site',scheduled_date:'2026-12-20',status:'scheduled'},
 {title:'Cleaning',location:'West site',scheduled_date:'2026-12-20',status:'completed'},
 {title:'Lawn service',scheduled_date:'2027-01-02',status:'scheduled'}
];
test('job list search is case insensitive and matches title and location across terms',()=>{
 assert.deepEqual(filterScheduledJobs(records,'2026-12','',' EXTERIOR  WEST '),[records[0]]);
 assert.deepEqual(filterScheduledJobs(records,'2026-12','','lawn missing'),[]);
 assert.deepEqual(filterScheduledJobs(records,'2027-01','','lawn'),[records[3]]);
});
test('month, day, search and status combine, without changing the source records',()=>{
 const before=JSON.stringify(records);
 assert.deepEqual(filterScheduledJobs(records,'2026-12'),[records[2],records[1],records[0]]);
 assert.deepEqual(filterScheduledJobs(records,'2026-12','2026-12-20','west','completed'),[records[2]]);
 assert.deepEqual(filterScheduledJobs(records,'2026-12','2026-12-20','west','in_progress'),[]);
 assert.deepEqual(filterScheduledJobs(records,'2026-12','','','scheduled'),[records[1]]);
 assert.equal(JSON.stringify(records),before);
});
