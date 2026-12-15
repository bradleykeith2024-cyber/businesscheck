import test from 'node:test';
import assert from 'node:assert/strict';
import {storeLoginState,consumeLoginState} from '../server-preparation/oidc-state.js';
import {finishAuthorization} from '../server-preparation/oidc-callback.js';
const flow={state:'a'.repeat(64),nonce:'b'.repeat(64),verifier:'c'.repeat(64)},browser='d'.repeat(64);
function mock(){let row;return {prepare(sql){return {bind(...args){return {async run(){row=args;return {meta:{changes:1}};},async first(){if(!row||row[0]!==args[0]||row[1]!==args[1]||row[4]<=args[2])return null;const result={nonce:row[2],verifier:row[3]};row=null;return result;}};}};}};}
test('state is browser-bound and single-use',async()=>{const db=mock();await storeLoginState(db,flow,browser,100);assert.equal(await consumeLoginState(db,flow.state,'e'.repeat(64),101),null);assert.deepEqual(await consumeLoginState(db,flow.state,browser,101),{nonce:flow.nonce,verifier:flow.verifier});assert.equal(await consumeLoginState(db,flow.state,browser,102),null);});
test('expired transaction rejected',async()=>{const db=mock();await storeLoginState(db,flow,browser,100);assert.equal(await consumeLoginState(db,flow.state,browser,700),null);});
test('callback rejects duplicate state before provider exchange',async()=>{const result=await finishAuthorization({db:null,request:new Request('https://app.example/api/auth-callback?state=a&state=b&code=c'),now:100,exchangeVerifiedIdentity:()=>assert.fail('unexpected exchange')});assert.equal(result,null);});
