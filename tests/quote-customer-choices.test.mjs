import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteCustomerChoices} from '../quote-builder.js';
test('fresh CRM picker exposes only valid IDs and trimmed display names',()=>{
 const records=[{id:'a',name:' Fictional customer ',phone:'PRIVATE_PHONE',email:'PRIVATE_EMAIL',notes:'PRIVATE_NOTES'},{id:'b',name:'Same name'},{id:'c',name:'Same name'},{id:'bad/id',name:'Invalid identifier'},{id:'d',name:'  '}];
 const doc={revision:1,payload:{records}},before=structuredClone(doc);
 assert.deepEqual([...quoteCustomerChoices(doc)],[['a','Fictional customer'],['b','Same name'],['c','Same name']]);
 assert.deepEqual(doc,before);
 assert.doesNotMatch(JSON.stringify([...quoteCustomerChoices(doc)]),/PRIVATE_/);
});
test('missing, stale or ambiguous customer records cannot be selected',()=>{
 for(const doc of [null,{revision:0,payload:{records:[]}},{revision:1,payload:{}},{revision:1,payload:{records:[{id:'a',name:'One'},{id:'a',name:'Two'}]}},{revision:1,payload:{records:Array.from({length:501},(_,i)=>({id:'id'+i,name:'Test'}))}}])assert.throws(()=>quoteCustomerChoices(doc));
 assert.equal(quoteCustomerChoices({revision:1,payload:{records:[]}}).size,0);
});
