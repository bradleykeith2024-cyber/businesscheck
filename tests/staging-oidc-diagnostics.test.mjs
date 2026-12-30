import test from 'node:test';
import assert from 'node:assert/strict';
import {safeStagingAuthCode,stagingAuthFailureMessage} from '../server-preparation/staging-oidc-diagnostics.js';
const origin='https://businesscheck-staging.pages.dev',url=origin+'/api/auth-callback';
const generic='Login failed. Please start again.';
const env=(patch={})=>({CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_STAGING_AUTH_DIAGNOSTICS:'true',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_ADMIN_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:'false',PAYMENT_SANDBOX_ORIGIN:origin,OIDC_REDIRECT_URI:url,DB:{prepare(){return {bind(){return {first:async()=>({origin})}}}}},...patch});
const message=(patch={},target=url,phase='provider_exchange',error={error:'invalid_client',error_description:'SECRET_PROVIDER_DESCRIPTION'})=>stagingAuthFailureMessage({request:new Request(target),env:env(patch),phase,error});
test('staging authentication diagnostics show only fixed phase and error categories',async()=>{
 assert.equal(await message(),generic+' Staging diagnostic: provider_exchange:invalid_client.');
 assert.equal(safeStagingAuthCode('admission',new Error('Account admission denied')),'admission:admission_denied');
 assert.equal(safeStagingAuthCode('provider_exchange',{cause:{error:'invalid_grant',error_description:'secret'}}),'provider_exchange:invalid_grant');
 assert.equal(safeStagingAuthCode('provider_exchange',{code:'OAUTH_INVALID_RESPONSE',message:'secret'}),'provider_exchange:OAUTH_INVALID_RESPONSE');
 assert.equal(safeStagingAuthCode('secret-code',{message:'private identity token',error:'secret',code:'secret'}),'unknown:unclassified');
 assert.equal(await message({},url,'account_session',{message:'secret account',code:'secret token'}),generic+' Staging diagnostic: account_session:unclassified.');
});
test('diagnostic is fail-closed for live hosts, absent marker, disabled flag or any active billing gate',async()=>{
 for(const patch of [{CUSTOMER_STAGING_AUTH_DIAGNOSTICS:'false'},{CUSTOMER_STAGING_AUTH_DIAGNOSTICS:undefined},{PAYMENT_SANDBOX_ENABLED:'true'},{PAYMENT_SANDBOX_ADMIN_ENABLED:'true'},{PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true'},{PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:'true'},{PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:undefined},{CUSTOMER_AUTH_ENABLED:'false'},{OIDC_REDIRECT_URI:'https://example.com/api/auth-callback'},{PAYMENT_SANDBOX_ORIGIN:'https://example.com'},{DB:{prepare(){throw Error('private data')}}}])assert.equal(await message(patch),generic);
 assert.equal(await message({},'https://businesscheckai.com/api/auth-callback'),generic);
 assert.equal(await message({},'https://preview.businesscheck-staging.pages.dev/api/auth-callback'),generic);
 assert.equal(await message({},origin+'/other'),generic);
 assert.equal(await message({DB:{prepare(){return {bind(){return {first:async()=>null}}}}}}),generic);
});
