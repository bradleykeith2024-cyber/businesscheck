import test from 'node:test';
import assert from 'node:assert/strict';
import {leadFollowUpDueAt,leadFollowUpDraft,followUpDelays} from '../lead-followups.js';

test('new requests are due immediately, contacted after 48 hours, quoted after 72 hours',()=>{
 const updated_at=1800000000;
 assert.equal(leadFollowUpDueAt({status:'new',updated_at}),updated_at);
 assert.equal(leadFollowUpDueAt({status:'contacted',updated_at}),updated_at+48*3600);
 assert.equal(leadFollowUpDueAt({status:'quoted',updated_at}),updated_at+72*3600);
 assert.equal(leadFollowUpDueAt({status:'contacted',updated_at:updated_at+60}),updated_at+60+followUpDelays.contacted);
});
test('won, closed, invalid statuses and invalid timestamps never produce reminders',()=>{
 for(const status of ['won','closed','unknown','constructor','__proto__'])assert.equal(leadFollowUpDueAt({status,updated_at:100}),null);
 for(const updated_at of [-1,NaN,'100',undefined,Number.MAX_SAFE_INTEGER])assert.equal(leadFollowUpDueAt({status:'quoted',updated_at}),null);
});
test('drafts stay related to the original request and make no pricing promises',()=>{
 assert.match(leadFollowUpDraft({status:'new',name:'Sam'}),/^Hi Sam, thanks for requesting a quote/);
 assert.match(leadFollowUpDraft({status:'contacted',name:'Sam'}),/recent service request/);
 assert.match(leadFollowUpDraft({status:'quoted',name:'Sam'}),/about your quote/);
 assert.throws(()=>leadFollowUpDraft({status:'closed',name:'Sam'}));
 assert.doesNotMatch(leadFollowUpDraft({status:'new',name:'Sam',service_request:'PRIVATE DETAILS'}),/PRIVATE DETAILS/);
});
