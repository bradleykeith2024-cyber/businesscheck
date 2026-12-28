import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../functions/api/documents.js';
const url='https://example.com/api/documents?workspace=w&key=customers';
function env(changes=1,doc={payload:'[]',revision:1}){
 return {CUSTOMER_AUTH_ENABLED:'true',DB:{prepare(sql){return {bind(...args){return {first:async()=>sql.includes('account_sessions')?{account_id:'a'}:doc,run:async()=>({meta:{changes}})};}};}}};
}
function req(method='GET',body,headers={},target=url){
 return new Request(target,{method,headers:{Origin:'https://example.com',Cookie:'__Host-bc_session='+'a'.repeat(64),'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
}
test('legacy document read remains available for recovery',async()=>{const r=await api.onRequestGet({request:req(),env:env()});assert.equal(r.status,200);assert.deepEqual(await r.json(),{payload:[],revision:1});});
test('missing document',async()=>assert.equal((await api.onRequestGet({request:req(),env:env(1,null)})).status,404));
test('invalid document key',async()=>assert.equal((await api.onRequestGet({request:req('GET',undefined,{},url.replace('customers','unknown')),env:env()})).status,400));
test('create document',async()=>assert.equal((await api.onRequestPost({request:req('POST',{payload:{records:[]},revision:0}),env:env()})).status,201));
test('duplicate or unauthorized creation',async()=>assert.equal((await api.onRequestPost({request:req('POST',{payload:{records:[]},revision:0}),env:env(0)})).status,409));
test('update revision',async()=>{const r=await api.onRequestPut({request:req('PUT',{payload:{records:[]},revision:1}),env:env()});assert.equal(r.status,200);assert.deepEqual(await r.json(),{revision:2});});
test('stale update rejected',async()=>assert.equal((await api.onRequestPut({request:req('PUT',{payload:{records:[]},revision:1}),env:env(0)})).status,409));
test('cross-origin update rejected',async()=>assert.equal((await api.onRequestPut({request:req('PUT',{payload:{records:[]},revision:1},{Origin:'https://other.example'}),env:env()})).status,403));
test('invalid create revision',async()=>assert.equal((await api.onRequestPost({request:req('POST',{payload:{records:[]},revision:1}),env:env()})).status,400));

test('invalid financial and expense payloads rejected on creation and update',async()=>{
 for(const key of ['drafts','performance']){
  const target=url.replace('customers',key);
  for(const [method,revision,handler] of [['POST',0,api.onRequestPost],['PUT',1,api.onRequestPut]]){
   const response=await handler({request:req(method,{payload:[],revision},{},target),env:env()});
   assert.equal(response.status,400);
  }
 }
});
test('empty valid financial documents accepted',async()=>{
 for(const key of ['drafts','performance']){
  const response=await api.onRequestPost({request:req('POST',{payload:{},revision:0},{},url.replace('customers',key)),env:env()});
  assert.equal(response.status,201);
 }
});
test('missing or ambiguous session cannot read or write',async()=>{
 for(const cookie of ['', '__Host-bc_session='+'a'.repeat(64)+'; __Host-bc_session='+'b'.repeat(64)]){
  assert.equal((await api.onRequestGet({request:req('GET',undefined,{Cookie:cookie}),env:env()})).status,401);
  assert.equal((await api.onRequestPost({request:req('POST',{payload:{records:[]},revision:0},{Cookie:cookie}),env:env()})).status,401);
 }
});

test('customer document writes reject malformed records without touching storage',async()=>{
 const record={id:'customer-1',name:'Fictional customer',status:'active',communications:[{date:'2026-12-27',channel:'Phone',note:'Fictional note'}]};
 for(const [method,revision,handler,success] of [['POST',0,api.onRequestPost,201],['PUT',1,api.onRequestPut,200]]){
  for(const payload of [[],{},null,{records:[null]},{records:[[]]},{records:[{}]},{records:[{...record,id:''}]},{records:[{...record,name:7}]},{records:[record,record]},{records:[{...record,communications:[null]}]},{records:[{...record,notes:{}}]}]){
   let writes=0;const fixture=env();const prepare=fixture.DB.prepare;
   fixture.DB.prepare=sql=>({bind(...args){const bound=prepare(sql).bind(...args);return {...bound,run:async()=>{writes++;return bound.run();}};}});
   const response=await handler({request:req(method,{payload,revision}),env:fixture});
   assert.equal(response.status,400);assert.equal(writes,0);
  }
  for(const payload of [{records:[]},{records:[record],websiteLeadSync:{enabled:true,seen:[]}}]){
   const response=await handler({request:req(method,{payload,revision}),env:env()});
   assert.equal(response.status,success);
  }
 }
});
