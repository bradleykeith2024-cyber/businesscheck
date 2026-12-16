import test from 'node:test';
import assert from 'node:assert/strict';
import {validContractPayload} from '../server-preparation/contract-validation.js';
import {validDocumentKey} from '../server-preparation/workspace-access.js';
const record={id:'contract-1',name:'Service draft',templateId:'service',body:'Editable draft',updatedAt:1};
test('valid named document drafts are accepted',()=>{
 assert.equal(validDocumentKey('contracts'),true);
 assert.equal(validContractPayload({documents:[record]}),true);
 assert.equal(validContractPayload({documents:[]}),true);
});
test('invalid drafts, duplicate IDs and excessive records are rejected',()=>{
 for(const r of [{...record,id:'bad id'},{...record,name:''},{...record,body:' '},{...record,body:'x'.repeat(16001)},{...record,templateId:'unknown'},{...record,updatedAt:-1}])assert.equal(validContractPayload({documents:[r]}),false);
 assert.equal(validContractPayload({documents:[record,record]}),false);
 assert.equal(validContractPayload({documents:Array.from({length:51},(_,i)=>({...record,id:String(i)}))}),false);
 assert.equal(validContractPayload(null),false);
});
