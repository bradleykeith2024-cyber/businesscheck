import test from 'node:test';
import assert from 'node:assert/strict';
import {validateWebsiteLead,validateLeadPage,validLeadSlug} from '../server-preparation/website-leads.js';
test('a lead needs only name, service request and one preferred contact method',()=>{
 const data={name:'Sam',serviceRequest:'Lawn mowing estimate',preferredContact:'phone',phone:'6065550123',contactConsent:true};
 assert.deepEqual(validateWebsiteLead(data),{name:'Sam',serviceRequest:'Lawn mowing estimate',phone:'+16065550123',email:'',preferredContact:'phone'});
 assert.equal(validateWebsiteLead({...data,preferredContact:'email',phone:'',email:'sam@example.test'}).email,'sam@example.test');
 for(const change of [{contactConsent:false},{phone:''},{preferredContact:'sms'},{serviceRequest:' '},{name:'x'.repeat(121)}])assert.throws(()=>validateWebsiteLead({...data,...change}));
});
test('public page settings require an explicit opt-in and privacy link',()=>{
 const data={slug:'example-services',businessName:'Example Services',enabled:false};
 assert.equal(validateLeadPage(data).enabled,false);
 assert.throws(()=>validateLeadPage({...data,enabled:true}));
 assert.equal(validateLeadPage({...data,enabled:true,privacyUrl:'https://example.test/privacy'}).enabled,true);
 assert.throws(()=>validateLeadPage({...data,privacyUrl:'javascript:alert(1)'}));
 assert.throws(()=>validateLeadPage({...data,privacyUrl:'https://user:pass@example.test/privacy'}));
 assert.equal(validLeadSlug('example-services'),true);
 for(const slug of ['a','-test','test-','a/b','Test','a'.repeat(81)])assert.equal(validLeadSlug(slug),false);
});

import {onRequestPut} from '../functions/api/website-leads.js';
test('publication is globally gated, owner-only, explicit, with owner role checked again at write',async()=>{
 const url='https://example.test/api/website-leads?workspace=fictional',base={slug:'example-service',businessName:'Fictional service',enabled:true,privacyUrl:'https://example.test/privacy',revision:0};
 let writes=0,role='owner',lastSql='';
 const DB={prepare(query){return {bind(...args){
  if(query.includes('FROM account_sessions'))return {first:async()=>({account_id:'fictional-owner'})};
  if(query.startsWith('SELECT role FROM memberships'))return {first:async()=>({role})};
  if(query.startsWith('INSERT INTO website_lead_pages'))return {run:async()=>{writes++;lastSql=query;return {meta:{changes:1}};}};
  throw Error('Unexpected query');
 }};}};
 const request=(data,enabled)=>onRequestPut({request:new Request(url,{method:'PUT',headers:{Origin:'https://example.test','Content-Type':'application/json',Cookie:'__Host-bc_session='+'a'.repeat(64)},body:JSON.stringify(data)}),env:{CUSTOMER_AUTH_ENABLED:'true',WEBSITE_LEADS_ENABLED:enabled,DB}});
 assert.equal((await request({...base,publishConfirmation:'PUBLISH QUOTE PAGE'},'false')).status,503);
 role='admin';assert.equal((await request({...base,publishConfirmation:'PUBLISH QUOTE PAGE'},'true')).status,403);
 role='owner';assert.equal((await request(base,'true')).status,400);
 assert.equal(writes,0);
 assert.equal((await request({...base,publishConfirmation:'PUBLISH QUOTE PAGE'},'true')).status,200);
 assert.match(lastSql,/m.role='owner'/);assert.equal(writes,1);
 role='admin';assert.equal((await request({...base,enabled:false},'false')).status,200);
 assert.match(lastSql,/m.role IN \('owner','admin'\)/);
});
