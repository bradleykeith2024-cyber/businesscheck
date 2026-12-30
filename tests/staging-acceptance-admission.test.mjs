import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedPilotAdmission,pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
const origin='https://businesscheck-staging.pages.dev', callback=origin+'/api/auth-callback';
const identity={email:'new-test@example.test',emailVerified:true};
function env(p={}){
 const DB={prepare(){return {bind(){return {first:async()=>({origin})}}}}};
 return {DB,CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',OIDC_REDIRECT_URI:callback,PAYMENT_SANDBOX_ORIGIN:origin,WORKSPACE_PRIVACY_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["original@example.test"]',CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'true',CUSTOMER_STAGING_ACCEPTANCE_EMAIL:identity.email,...p};
}
const admit=(p={},i=identity,url=callback)=>verifiedPilotAdmission(i,env(p),new Request(url));
test('only explicitly designated verified internal acceptance identity admitted on exact isolated staging callback',async()=>{
 assert.equal(await admit(),true);
 assert.equal(await admit({},{email:'NEW-TEST@EXAMPLE.TEST',emailVerified:true}),true);
 assert.equal(await admit({},{email:'other@example.test',emailVerified:true}),false);
 assert.equal(await admit({},{...identity,emailVerified:false}),false);
 assert.equal(await admit({CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'false'}),false);
 assert.equal(await admit({CUSTOMER_STAGING_ACCEPTANCE_EMAIL:'not-a-valid-email'}),false);
 assert.equal(await admit({},identity,'https://businesscheckai.com/api/auth-callback'),false);
 assert.equal(await admit({},identity,'https://another.businesscheck-staging.pages.dev/api/auth-callback'),false);
 assert.equal(await admit({},identity,origin+'/other'),false);
 assert.equal(await admit({DB:{prepare(){return {bind(){return {first:async()=>null}}}}}}),false);
 assert.equal(await admit({DB:{prepare(){return {bind(){return {first:async()=>({origin:'https://example.test'})}}}}}}),false);
 assert.equal(await admit({CUSTOMER_AUTH_ENABLED:'false'}),false);
 assert.equal(await admit({CUSTOMER_PILOT_ENABLED:'false'}),false);
 assert.equal(await admit({OIDC_LOGIN_ENABLED:'false'}),false);
 assert.equal(await admit({OIDC_REDIRECT_URI:'https://example.test/api/auth-callback'}),false);
 assert.equal(await admit({WORKSPACE_PRIVACY_ENABLED:'false'}),false);
 assert.equal(await admit({CUSTOMER_EXTERNAL_PILOT_ENABLED:'true'}),false);
 assert.equal(await admit({CUSTOMER_PILOT_EMAILS:'[]'}),false);
});
test('original internal allowlist behavior remains unchanged; temporary identity is not a permanent internal entry',async()=>{
 let e=env();
 assert.equal(pilotAllowsIdentity(identity,e),false);
 assert.equal(pilotAllowsIdentity({email:'original@example.test',emailVerified:true},e),true);
 assert.equal(await admit({CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'false'},{email:'original@example.test',emailVerified:true}),true);
});
