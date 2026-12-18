import test from 'node:test';
import assert from 'node:assert/strict';
import {beginAuthorization,hashAuthorizationState} from '../server-preparation/oidc-flow.js';
import {onRequestGet as login} from '../functions/api/login.js';
import {onRequestGet as callback} from '../functions/api/auth-callback.js';
const config={authorizationEndpoint:'https://id.example/authorize',clientId:'test',redirectUri:'https://app.example/api/auth-callback'};
test('authorization generates independent state nonce and PKCE challenge',async()=>{
 const flow=await beginAuthorization(config),url=new URL(flow.url);
 assert.equal(url.searchParams.get('state'),flow.state);
 assert.equal(url.searchParams.get('nonce'),flow.nonce);
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(flow.verifier));
 assert.equal(url.searchParams.get('code_challenge'),Buffer.from(digest).toString('base64url'));
 assert.notEqual(flow.state,flow.nonce);
 assert.notEqual(flow.state,(await beginAuthorization(config)).state);
});
test('Google authorization prompts account selection without a stale login hint',async()=>{
 const url=new URL((await beginAuthorization({...config,authorizationEndpoint:'https://accounts.google.com/o/oauth2/v2/auth?login_hint=old%40example.test'})).url);
 assert.equal(url.searchParams.get('prompt'),'select_account');
 assert.equal(url.searchParams.has('login_hint'),false);
 assert.equal(url.searchParams.get('scope'),'openid email');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.equal(new URL((await beginAuthorization(config)).url).searchParams.has('prompt'),false);
});
test('insecure authorization URL rejected',async()=>{await assert.rejects(beginAuthorization({...config,authorizationEndpoint:'http://id.example'}));});
test('malformed state rejected',async()=>{await assert.rejects(hashAuthorizationState('bad'));});
test('login disabled without configuration',async()=>{assert.equal((await login({request:new Request('https://app.example/api/login'),env:{}})).status,503);});
test('callback disabled without configuration',async()=>{assert.equal((await callback({request:new Request(config.redirectUri),env:{}})).status,503);});
