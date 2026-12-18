import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedPrivacyState} from '../workspace-privacy.js';

const pending={id:'fictional-request',requested_at:1797616800};
test('verified privacy status accepts only explicit null or a valid pending request',()=>{
 assert.equal(verifiedPrivacyState('status',{pending:null}),null);
 assert.deepEqual(verifiedPrivacyState('status',{pending}),pending);
 for(const data of [null,[],{}, {pending:undefined},{pending:false},{pending:{}},{pending:{id:'bad id',requested_at:1}},{pending:{id:'fixture',requested_at:'yesterday'}}]){
  assert.throws(()=>verifiedPrivacyState('status',data));
 }
});
test('deletion request must explicitly be review-only and include pending state',()=>{
 assert.deepEqual(verifiedPrivacyState('request_deletion',{pending,deletionPerformed:false}),pending);
 for(const data of [{pending:null,deletionPerformed:false},{pending},{pending,deletionPerformed:true},{pending:{},deletionPerformed:false},{cancelled:true,pending:null}]){
  assert.throws(()=>verifiedPrivacyState('request_deletion',data));
 }
});
test('cancellation must explicitly confirm success and no pending request',()=>{
 assert.equal(verifiedPrivacyState('cancel_deletion',{pending:null,cancelled:true}),null);
 for(const data of [{pending:null},{pending:null,cancelled:false},{pending,cancelled:true},{cancelled:true},{pending:null,deletionPerformed:false}]){
  assert.throws(()=>verifiedPrivacyState('cancel_deletion',data));
 }
});
test('unknown actions cannot verify a response',()=>assert.throws(()=>verifiedPrivacyState('unknown',{pending:null,cancelled:true})));
