import test from 'node:test';
import assert from 'node:assert/strict';
import {publicRegistrationAvailable,verifiedPublicAdmission,publicLoginRate} from '../server-preparation/public-registration.js';
import {onRequestGet as registrationStatus} from '../functions/api/registration-status.js';
const origin='https://businesscheckai.com',request=new Request(origin+'/api/auth-callback');
const identity={issuer:'https://accounts.google.com',subject:'fixture-subject',email:'owner@example.test',emailVerified:true};
const config={PUBLIC_REGISTRATION_ENABLED:'true',PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture',OIDC_CLIENT_SECRET:'fixture',REGISTRATION_RATE_SECRET:'x'.repeat(48)};
function db({marker=false,existing=false,allowed=true,fail=false}={}){
 const scopes=[];
 return {scopes,prepare(sql){
 if(sql.includes('payment_sandbox_environment'))return {async all(){return {success:!fail,results:marker?[{id:1}]:[]}}};
 if(sql.includes('account_identities'))return {bind(){return {async first(){return existing?{account_id:'fixture'}:null}}}};
 if(sql.includes('request_windows'))return {bind(scope,start,limit){scopes.push({scope,start,limit});return {async run(){return {success:true,results:allowed?[{scope,window_start:start,requests:1}]:[]}}}}};
 throw Error('Unexpected query');
 }};
}
test('public registration is closed by default, exact canonical production only, and excludes sandbox DB',async()=>{
 const env={...config,DB:db()};
 assert.equal(await publicRegistrationAvailable(env,request),true);
 for(const key of ['PUBLIC_REGISTRATION_ENABLED','PUBLIC_CUSTOMER_ACCESS_ENABLED','CUSTOMER_AUTH_ENABLED','OIDC_LOGIN_ENABLED','WORKSPACE_PRIVACY_ENABLED','REGISTRATION_RATE_SECRET','OIDC_ISSUER','OIDC_REDIRECT_URI','OIDC_AUTHORIZATION_ENDPOINT','OIDC_CLIENT_ID','OIDC_CLIENT_SECRET'])assert.equal(await publicRegistrationAvailable({...env,[key]:''},request),false,key);
 assert.equal(await publicRegistrationAvailable(env,new Request('https://businesscheck-staging.pages.dev/api/auth-callback')),false);
 assert.equal(await publicRegistrationAvailable({...env,DB:db({marker:true})},request),false);
 assert.equal(await publicRegistrationAvailable({...env,DB:db({fail:true})},request),false);
 const status=await registrationStatus({request,env});assert.equal(status.headers.get('Cache-Control'),'no-store');assert.deepEqual(await status.json(),{registrationOpen:true,customerAccess:true});
});
test('only verified Google identities can provision; existing identities do not consume signup budget',async()=>{
 const DB=db(),env={...config,DB};
 for(const patch of [{emailVerified:false},{email:'invalid'},{issuer:'https://bad.example.test'},{subject:''}])assert.equal(await verifiedPublicAdmission({...identity,...patch},env,request,1000),false);
 assert.equal(await verifiedPublicAdmission(identity,env,request,1000),true);
 assert.deepEqual(DB.scopes,[{scope:'public-registration:create',start:0,limit:500}]);
 assert.equal(await verifiedPublicAdmission(identity,{...env,DB:db({allowed:false})},request,1000),false);
 const existing=db({existing:true,allowed:false});assert.equal(await verifiedPublicAdmission(identity,{...env,DB:existing},request,1000),true);assert.deepEqual(existing.scopes,[]);
 assert.equal(await verifiedPublicAdmission(identity,{...env,PUBLIC_REGISTRATION_ENABLED:'false',DB:existing},request,1000),true);
 assert.equal(await verifiedPublicAdmission(identity,{...env,PUBLIC_REGISTRATION_ENABLED:'false',DB:db()},request,1000),false);
});
test('login rate uses hashed edge IP and fails closed without trusted address',async()=>{
 const DB=db(),env={...config,DB};
 await assert.rejects(publicLoginRate(env,request,1000),/source unavailable/);
 const r=new Request(origin+'/api/login',{headers:{'CF-Connecting-IP':'192.0.2.1'}});
 assert.equal((await publicLoginRate(env,r,1000)).allowed,true);
 assert.match(DB.scopes[0].scope,/^public-registration:login:[a-f0-9]{64}$/);
 assert.equal(DB.scopes[0].scope.includes('192.0.2.1'),false);
 assert.equal((await publicLoginRate({...env,DB:db({allowed:false})},r,1000)).allowed,false);
});
