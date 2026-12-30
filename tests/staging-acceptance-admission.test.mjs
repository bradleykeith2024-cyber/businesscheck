import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedPilotAdmission,pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
const origin='https://businesscheck-staging.pages.dev',callback=origin+'/api/auth-callback';
const identity={email:'support-test@example.test',emailVerified:true,issuer:'https://accounts.google.com',subject:'verified-test-subject'};
const pairs=[{account:'existing-fixture-owner',workspace:'fixture-19'},{account:'existing-fixture-owner',workspace:'fixture-49'}];
const fixtureDB=({marker=origin,account={account_id:pairs[0].account,email:identity.email},owned=2}={})=>({prepare(sql){return {bind(...args){return {first:async()=>{
 if(sql.includes('payment_sandbox_environment'))return marker?{origin:marker}:null;
 if(sql.includes('account_identities'))return args[0]===identity.issuer&&args[1]===identity.subject?account:null;
 if(sql.includes('memberships'))return args[0]===pairs[0].account&&args[1]===pairs[0].workspace&&args[2]===pairs[1].workspace?{n:owned}:null;
 throw Error('Unexpected query');
 }}}}}});
function env(p={}){return {DB:fixtureDB(),CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',OIDC_REDIRECT_URI:callback,PAYMENT_SANDBOX_ORIGIN:origin,WORKSPACE_PRIVACY_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["original@example.test"]',CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'true',PAYMENT_SANDBOX_TAX_MODE:'stripe_automatic_exclusive',PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify(pairs),...p};}
const admit=(p={},i=identity,url=callback)=>verifiedPilotAdmission(i,env(p),new Request(url));
test('only the verified existing Google fixture owner may enter designated exact staging acceptance path',async()=>{
 assert.equal(await admit(),true);
 assert.equal(await admit({},{...identity,email:'SUPPORT-TEST@EXAMPLE.TEST'}),true);
 assert.equal(await admit({},{...identity,email:'other@example.test'}),false);
 assert.equal(await admit({},{...identity,emailVerified:false}),false);
 assert.equal(await admit({},{...identity,issuer:'https://example.test'}),false);
 assert.equal(await admit({},{...identity,subject:'unrecognized-identity'}),false);
 assert.equal(await admit({DB:fixtureDB({account:null})}),false);
 assert.equal(await admit({DB:fixtureDB({account:{account_id:'other-owner',email:identity.email}})}),false);
 assert.equal(await admit({DB:fixtureDB({account:{account_id:pairs[0].account,email:'different@example.test'}})}),false);
 assert.equal(await admit({DB:fixtureDB({owned:1})}),false);
 assert.equal(await admit({DB:fixtureDB({marker:null})}),false);
 assert.equal(await admit({DB:fixtureDB({marker:'https://wrong.example.test'})}),false);
 assert.equal(await admit({},identity,'https://businesscheckai.com/api/auth-callback'),false);
 assert.equal(await admit({},identity,'https://preview.businesscheck-staging.pages.dev/api/auth-callback'),false);
 assert.equal(await admit({},identity,origin+'/other'),false);
 for(const patch of [{CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'false'},{CUSTOMER_AUTH_ENABLED:'false'},{CUSTOMER_PILOT_ENABLED:'false'},{OIDC_LOGIN_ENABLED:'false'},{OIDC_REDIRECT_URI:'https://example.test/api/auth-callback'},{WORKSPACE_PRIVACY_ENABLED:'false'},{CUSTOMER_EXTERNAL_PILOT_ENABLED:'true'},{PAYMENT_SANDBOX_TAX_MODE:'off'},{PAYMENT_SANDBOX_TAX_TEST_PAIRS:'invalid'},{PAYMENT_SANDBOX_TAX_TEST_PAIRS:'[]'},{PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify([pairs[0],pairs[0]])},{PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify([pairs[0],{...pairs[1],account:'other'}])}])assert.equal(await admit(patch),false);
});
test('existing pilot admission stays unchanged; separate staging fixture mapping does not rewrite list',async()=>{
 assert.equal(pilotAllowsIdentity(identity,env()),false);
 assert.equal(pilotAllowsIdentity({email:'original@example.test',emailVerified:true},env()),true);
 assert.equal(await admit({CUSTOMER_STAGING_ACCEPTANCE_ENABLED:'false'},{email:'original@example.test',emailVerified:true}),true);
 assert.equal(await admit({CUSTOMER_PILOT_EMAILS:'[]'}),true);
 assert.equal(await admit({CUSTOMER_PILOT_EMAILS:'[]'},{...identity,subject:'other'}),false);
});
