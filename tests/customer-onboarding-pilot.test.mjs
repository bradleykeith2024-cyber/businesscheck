import {stagingChecks} from '../functions/api/staging-readiness.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {onboardingState} from '../customer-onboarding.js';
import {pilotEmailList,pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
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

test('staging launch diagnostics redact all private allowlist and credential values',()=>{
 const origin='https://businesscheck-staging.pages.dev';
 const env={CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["private@example.test","PRIVATE@example.test"]',PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["opaque-admin-id"]',OIDC_CLIENT_ID:'private-client-id',OIDC_CLIENT_SECRET:'private-client-secret',STRIPE_TEST_SECRET:'sk_test_privateexample',STRIPE_TEST_WEBHOOK_SECRET:'whsec_privateexample',CUSTOMER_AI_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false'};
 assert.equal(pilotEmailList(env).length,1);
 const d=stagingChecks(env,origin);
 assert.equal(d.pilot.invitedEmailCount,1);
 assert.equal(d.pilot.allowlistConfigured,true);
 assert.equal(d.pilot.feedbackAdminConfigured,true);
 assert.equal(d.pilot.optionalServiceFlags.customerAI,false);
 assert.equal(d.pilot.optionalServiceFlags.paymentSandbox,false);
 const serialized=JSON.stringify(d);
 for(const secret of ['private@example.test','opaque-admin-id','private-client-id','private-client-secret','sk_test_privateexample','whsec_privateexample'])assert.equal(serialized.includes(secret),false);
 const invalid=stagingChecks({...env,CUSTOMER_PILOT_EMAILS:'invalid',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'[null]'},origin);
 assert.equal(invalid.pilot.allowlistConfigured,false);
 assert.equal(invalid.pilot.invitedEmailCount,0);
 assert.equal(invalid.pilot.feedbackAdminConfigured,false);
});
