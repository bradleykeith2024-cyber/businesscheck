import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../functions/api/chat.js',import.meta.url),'utf8');
const {onRequestPost,onRequestGet}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const url='https://example.com/api/chat';
const env={PROTOTYPE_AI_ENABLED:'true',TEST_PASSWORD:'test-only',AI:{run:async()=>({response:'Mock answer'})}};
async function call(body,headers={},override=env){
 return onRequestPost({request:new Request(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),env:override});
}
test('reject cross-origin',async()=>assert.equal((await call({}, {Origin:'https://other.example'})).status,403));
test('reject wrong media type',async()=>assert.equal((await call({}, {'Content-Type':'text/plain'})).status,415));
test('reject unauthorized and prevent caching',async()=>{const r=await call({message:'hello'});assert.equal(r.status,401);assert.equal(r.headers.get('Cache-Control'),'no-store');});
test('reject oversized message',async()=>assert.equal((await call({password:'test-only',message:'a'.repeat(4001)})).status,400));
test('missing AI binding',async()=>assert.equal((await call({password:'test-only',message:'hello'},{},{PROTOTYPE_AI_ENABLED:'true',TEST_PASSWORD:'test-only'})).status,503));
test('empty provider response',async()=>assert.equal((await call({password:'test-only',message:'hello'},{},{...env,AI:{run:async()=>({})}})).status,502));
test('authorized request with mocked provider',async()=>{const r=await call({password:'test-only',message:'hello'},{Origin:'https://example.com'});assert.equal(r.status,200);assert.equal((await r.json()).response,'Mock answer');assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');});

test('prototype capability exposes only a non-cacheable boolean and never calls AI',async()=>{
 let calls=0;
 const active={...env,AI:{run:async()=>{calls++;throw Error('Provider must not be called');}}};
 for(const [extra,expected] of [
  [{},true],[{PROTOTYPE_AI_ENABLED:undefined},false],[{CUSTOMER_AI_ENABLED:'true'},false],
  [{CUSTOMER_AUTH_ENABLED:'true'},false],[{CUSTOMER_PILOT_ENABLED:'true'},false],
  [{OIDC_LOGIN_ENABLED:'true'},false],[{TEST_PASSWORD:undefined},false],[{AI:undefined},false]
 ]){
  const r=onRequestGet({env:{...active,...extra}});
  assert.equal(r.status,200);
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
  assert.deepEqual(await r.json(),{prototypeAvailable:expected});
 }
 assert.equal(calls,0);
});
