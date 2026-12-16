import test from 'node:test';
import assert from 'node:assert/strict';
import {onboardingState} from '../customer-onboarding.js';
import {pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
test('onboarding uses saved profile fields and does not require optional personal information',()=>{
 const profile={name:'Example Services',industry:'Landscaping',services:'Mowing'};
 assert.equal(onboardingState(profile,'owner').profileReady,true);
 for(const key of ['name','industry','services'])assert.equal(onboardingState({...profile,[key]:'  '},'owner').profileReady,false);
 assert.equal(onboardingState(null,'owner').profileReady,false);
});
test('onboarding guidance limits management actions to owners and admins',()=>{
 for(const role of ['owner','admin'])assert.deepEqual(onboardingState({},role).steps.map(s=>s.key),['profile','jobs','customers','quotes','assistant']);
 for(const role of ['member','viewer'])assert.deepEqual(onboardingState({},role).steps.map(s=>s.key),['jobs','assistant']);
 assert.equal(onboardingState({},'unknown'),null);
});
test('pilot admission accepts only explicitly enabled verified allowlisted identities',()=>{
 const env={CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["owner@example.test"]'};
 const identity={email:'Owner@example.test',emailVerified:true};
 assert.equal(pilotAllowsIdentity(identity,env),true);
 for(const patch of [{emailVerified:false},{email:'other@example.test'},{email:'owner+tag@example.test'},{email:'owner@example.test.evil'}])assert.equal(pilotAllowsIdentity({...identity,...patch},env),false);
 for(const patch of [{CUSTOMER_PILOT_ENABLED:'false'},{CUSTOMER_PILOT_EMAILS:'[]'},{CUSTOMER_PILOT_EMAILS:'not-json'},{CUSTOMER_PILOT_EMAILS:'["owner@example.test",null]'}])assert.equal(pilotAllowsIdentity(identity,{...env,...patch}),false);
});
