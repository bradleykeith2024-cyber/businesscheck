import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareLeadCustomer} from '../lead-customer-conversion.js';

const lead={id:'lead-1',name:'Sam',phone:'+16065550123',email:'sam@example.test',service_request:'Lawn maintenance estimate'};
const options={id:'customer-1',now:'2026-12-16T12:00:00.000Z',followUp:'2026-12-20'};
test('creates prospective customer without changing the input or implying a sale',()=>{
 const original={records:[],other:'preserve'};
 const result=prepareLeadCustomer(original,lead,options);
 assert.equal(result.kind,'created');
 assert.equal(result.record.status,'prospective');
 assert.equal(result.record.followUp,options.followUp);
 assert.equal(result.record.sourceLeadId,lead.id);
 assert.equal(result.record.notes,lead.service_request);
 assert.equal(result.record.lastService,'');
 assert.equal(result.payload.other,'preserve');
 assert.equal(original.records.length,0);
});
test('matches normalized contact details and repeat source lead',()=>{
 for(const record of [{name:'Existing',phone:'(606) 555-0123'},{name:'Existing',email:' SAM@EXAMPLE.TEST '},{name:'Existing',sourceLeadId:lead.id}]){
  assert.deepEqual(prepareLeadCustomer({records:[record]},lead,options),{kind:'existing',name:'Existing'});
 }
});
test('rejects invalid follow-up dates, missing contacts and capacity overflow',()=>{
 assert.throws(()=>prepareLeadCustomer({records:[]},lead,{...options,followUp:'2026-02-30'}));
 assert.throws(()=>prepareLeadCustomer({records:[]},{...lead,phone:'',email:''},options));
 assert.throws(()=>prepareLeadCustomer({records:Array.from({length:500},(_,i)=>({id:String(i)}))},lead,options));
});
