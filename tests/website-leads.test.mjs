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
