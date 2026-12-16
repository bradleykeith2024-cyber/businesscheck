import test from 'node:test';
import assert from 'node:assert/strict';
import {validContractDate,validTracking,contractDeadlines,localContractDate} from '../contract-tracking.js';
import {validContractPayload} from '../server-preparation/contract-validation.js';
test('validate real calendar dates and optional tracking fields',()=>{
 assert.equal(validContractDate('2028-02-29'),true);
 for(const value of ['2026-02-29','2026-04-31','2026-1-01','2201-01-01',null])assert.equal(validContractDate(value),false);
 assert.equal(validTracking({}),true);
 assert.equal(validTracking({status:'active',expiresOn:'2027-01-01',renewalReviewOn:''}),true);
 assert.equal(validTracking({status:'signed'}),false);
 assert.equal(validTracking({expiresOn:'2026-02-30'}),false);
 assert.equal(localContractDate(new Date(2026,11,16,23,59)),'2026-12-16');
});
test('deadline watch includes overdue and next 30 days but only sent or active documents',()=>{
 const records=[
 {id:'a',name:'A',status:'active',expiresOn:'2026-12-15',renewalReviewOn:'2026-12-16'},
 {id:'b',name:'B',status:'sent',expiresOn:'2027-01-15',renewalReviewOn:'2027-01-16'},
 {id:'c',name:'C',status:'draft',expiresOn:'2026-12-16'},
 {id:'d',name:'D',status:'ended',expiresOn:'2026-12-16'}];
 assert.deepEqual(contractDeadlines(records,'2026-12-16').map(x=>[x.id,x.daysRemaining]),[['a',-1],['a',0],['b',30]]);
});
test('contract validator accepts legacy records and rejects invalid tracking metadata',()=>{
 const r={id:'one',name:'Agreement',templateId:'service',body:'Draft',updatedAt:1};
 assert.equal(validContractPayload({documents:[r]}),true);
 assert.equal(validContractPayload({documents:[{...r,status:'active',expiresOn:'2027-01-01'}]}),true);
 assert.equal(validContractPayload({documents:[{...r,status:'unknown'}]}),false);
});
