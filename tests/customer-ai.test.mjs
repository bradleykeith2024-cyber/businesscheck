import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestPost} from '../functions/api/chat.js';
const url='https://example.com/api/chat';
function request(extra={},origin='https://example.com'){
 return new Request(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({message:'Hello',password:'test',workspace:'w',...extra})});
}
function setup(extra={}){
 let calls=0;
 const env={TEST_PASSWORD:'test',CUSTOMER_AI_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',DB:{},AI:{run:async()=>{calls++;return {response:'ok'};}},...extra};
 return {env,calls:()=>calls};
}
for(const [name,extra,body,origin,status] of [
 ['test password cannot bypass customer session',{}, {},undefined,401],
 ['missing database fails closed',{DB:undefined},{},undefined,503],
 ['disabled customer authentication fails closed',{CUSTOMER_AUTH_ENABLED:'false'},{},undefined,503],
 ['invalid workspace rejected',{}, {workspace:''},undefined,400],
 ['cross-origin request rejected',{}, {},'https://other.example',403],
 ['invalid search flag rejected',{}, {webSearch:'true'},undefined,400]
]){
 test(name,async()=>{const s=setup(extra);const r=await onRequestPost({request:request(body,origin),env:s.env});assert.equal(r.status,status);assert.equal(s.calls(),0);});
}
test('existing test mode remains available',async()=>{const s=setup({CUSTOMER_AI_ENABLED:'false'});const r=await onRequestPost({request:request(),env:s.env});assert.equal(r.status,200);assert.equal(s.calls(),1);});

test('personalization cannot bypass authentication',async()=>{const s=setup();const r=await onRequestPost({request:request({useBusinessProfile:true}),env:s.env});assert.equal(r.status,401);assert.equal(s.calls(),0);});
test('legacy preview ignores supplied personalization fields',async()=>{let messages;const s=setup({CUSTOMER_AI_ENABLED:'false',AI:{run:async(_,args)=>{messages=args.messages;return {response:'ok'};}}});const r=await onRequestPost({request:request({useBusinessProfile:true,profile:{name:'PRIVATE_TEST_MARKER',aiPersonalization:true}}),env:s.env});assert.equal(r.status,200);assert.ok(!JSON.stringify(messages).includes('PRIVATE_TEST_MARKER'));});
