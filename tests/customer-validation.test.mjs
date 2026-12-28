import test from 'node:test';
import assert from 'node:assert/strict';
import {validCustomerPayload} from '../server-preparation/customer-validation.js';
const record={id:'fixture-customer',name:'Fictional customer'};
test('valid existing minimal records and separately managed sync metadata stay compatible',()=>{
 for(const payload of [{records:[]},{records:[record],other:{preserve:true}},{records:[{...record,status:'active',nextService:'old date',communications:[{date:'2026-12-27',channel:'Phone',note:'Test'}]}],bookingCrmSync:{enabled:false,seen:[]}}])assert.equal(validCustomerPayload(payload),true);
});
test('rejects unusable customer collections without mutating data',()=>{
 for(const payload of [null,[],{}, {records:[null]}, {records:[record,record]}, {records:[{...record,communications:[null]}]}, {records:[{...record,communications:[[]]}]}, {records:[{...record,communications:{}}]}, {records:[{...record,communications:[{note:4}]}]}, {records:[{...record,id:' '}]}]){
  const before=JSON.stringify(payload);assert.equal(validCustomerPayload(payload),false);assert.equal(JSON.stringify(payload),before);
 }
});
test('customer and contact-history bounds match editor limits',()=>{
 const records=Array.from({length:500},(_,i)=>({id:'fixture-'+i,name:'Fictional'}));
 assert.equal(validCustomerPayload({records}),true);
 assert.equal(validCustomerPayload({records:[...records,record]}),false);
 const communications=Array.from({length:30},()=>({note:'Fictional'}));
 assert.equal(validCustomerPayload({records:[{...record,communications}]}),true);
 assert.equal(validCustomerPayload({records:[{...record,communications:[...communications,{note:'Fictional'}]}]}),false);
});
