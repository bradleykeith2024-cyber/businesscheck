import test from 'node:test';
import assert from 'node:assert/strict';
import {customerServiceCategory,customerServiceDateCounts} from '../customer-manager.js';
import {customerServiceDraft,validCustomerServiceDraft} from '../growth-engine.js';
const day='2026-12-28',record=(nextService,status='active')=>({nextService,status,name:'PRIVATE_NAME'});
test('service dates use calendar-day boundaries across months and years',()=>{
 for(const [date,expected] of [['2026-12-27','past'],['2026-12-28','today'],['2026-12-29','soon'],['2027-01-04','soon'],['2027-01-05','later']])assert.equal(customerServiceCategory(record(date),day),expected);
 assert.equal(customerServiceCategory(record('2028-02-29'),'2028-02-28'),'soon');
});
test('missing, malformed and non-active records do not imply overdue service',()=>{
 for(const date of [null,undefined,''])assert.equal(customerServiceCategory(record(date),day),'missing');
 for(const date of ['2026-02-29','2026-13-01',' 2026-12-28','2026-12-28T00:00Z',42])assert.equal(customerServiceCategory(record(date),day),'invalid');
 for(const status of ['former','inactive','unknown'])assert.equal(customerServiceCategory(record('2026-01-01',status),day),'excluded');
 assert.equal(customerServiceCategory(record(day,'prospective'),day),'today');
});
test('summary counts only records for review, omits names, and keeps unavailable evidence distinct',()=>{
 const rows=[record('2026-12-27'),record(day,'prospective'),record('2027-01-01'),record('2027-01-31'),record(''),record('bad'),record(day,'inactive')];
 const before=structuredClone(rows),result=customerServiceDateCounts(rows,day);
 assert.deepEqual(result,{past:1,today:1,soon:1,later:1,missing:1,invalid:1,excluded:1});
 assert.deepEqual(rows,before);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_NAME/);
 assert.equal(customerServiceDateCounts(null,day),null);
 assert.equal(customerServiceDateCounts(rows,'bad'),null);
 assert.equal(customerServiceDateCounts(Array(501).fill(record(day)),day),null);
});


test('customer service drafts copy only title and safe future or today dates',()=>{
 const customer={status:'active',service:'  Fictional   mowing ',nextService:'2027-01-02',name:'PRIVATE_NAME',email:'PRIVATE_EMAIL',notes:'PRIVATE_NOTES'};
 assert.deepEqual(customerServiceDraft(customer,day),{title:'Fictional mowing',date:'2027-01-02'});
 for(const date of [day,'2026-12-27','invalid',''])assert.deepEqual(customerServiceDraft({...customer,nextService:date},day),{title:'Fictional mowing',date:date===day?day:''});
 for(const status of ['inactive','former',''])assert.equal(customerServiceDraft({...customer,status},day),null);
 for(const service of ['',null,'x'.repeat(161)])assert.equal(customerServiceDraft({...customer,service},day),null);
 for(const draft of [{title:'Fictional',date:'2026-12-27'},{title:'Fictional',date:'bad'},{title:'Fictional',date:'',customer:'PRIVATE'},{title:' ',date:''}])assert.equal(validCustomerServiceDraft(draft,day),false);
});
