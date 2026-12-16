import test from 'node:test';
import assert from 'node:assert/strict';
import {validEstimatePayload} from '../server-preparation/estimate-validation.js';
import {validDocumentKey} from '../server-preparation/workspace-access.js';
const record={id:'test-1',name:'Service estimate',updatedAt:1,input:{sections:[{length:10,width:20}],materials:[],crewSize:2,laborBasis:'area',productivity:100,hourlyLaborCost:25}};
test('valid saved estimate document and empty list accepted',()=>{
 assert.equal(validDocumentKey('estimates'),true);
 assert.equal(validEstimatePayload({estimates:[record]}),true);
 assert.equal(validEstimatePayload({estimates:[]}),true);
});
test('invalid identifiers, duplicates and malformed inputs rejected',()=>{
 for(const r of [{...record,id:'bad id'},{...record,name:''},{...record,updatedAt:-1},{...record,input:{...record.input,crewSize:0}},{...record,input:{...record.input,sections:[]}},{...record,input:{...record.input,materials:[null]}}])assert.equal(validEstimatePayload({estimates:[r]}),false);
 assert.equal(validEstimatePayload({estimates:[record,record]}),false);
 assert.equal(validEstimatePayload({}),false);
 assert.equal(validEstimatePayload(null),false);
 assert.equal(validEstimatePayload({estimates:Array.from({length:51},(_,i)=>({...record,id:String(i)}))}),false);
});
