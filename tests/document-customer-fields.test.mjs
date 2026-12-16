import test from 'node:test';
import assert from 'node:assert/strict';
import {customerTemplateOptions,customerTemplateFields} from '../document-customer-fields.js';
test('only explicit name and service fields are offered, in name order',()=>{
 const result=customerTemplateOptions({records:[{id:'2',name:'Zed',service:'Lawn care',email:'private@example.test',notes:'private',communications:[{}]},{id:'1',name:'Alice',phone:'555-5555'},{id:'1',name:'Duplicate'},null,{id:'3',name:' '}]});
 assert.deepEqual(result,[{id:'1',name:'Alice',service:''},{id:'2',name:'Zed',service:'Lawn care'}]);
 assert.deepEqual(customerTemplateFields(result[1]),{customer:'Zed',scope:'Lawn care'});
 assert.deepEqual(customerTemplateFields(result[0]),{customer:'Alice'});
});
test('customer fields are bounded and invalid records are rejected',()=>{
 const result=customerTemplateOptions({records:[{id:'1',name:'a'.repeat(130),service:'b'.repeat(300)}]});
 assert.equal(result[0].name.length,120);assert.equal(result[0].service.length,200);
 assert.throws(()=>customerTemplateOptions({}));assert.throws(()=>customerTemplateFields(null));
});
