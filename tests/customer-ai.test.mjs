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
test('explicit isolated prototype remains available',async()=>{const s=setup({CUSTOMER_AI_ENABLED:'false',CUSTOMER_AUTH_ENABLED:'false',PROTOTYPE_AI_ENABLED:'true'});const r=await onRequestPost({request:request(),env:s.env});assert.equal(r.status,200);assert.equal(s.calls(),1);});

test('personalization cannot bypass authentication',async()=>{const s=setup();const r=await onRequestPost({request:request({useBusinessProfile:true}),env:s.env});assert.equal(r.status,401);assert.equal(s.calls(),0);});
test('legacy preview ignores supplied personalization fields',async()=>{let messages;const s=setup({CUSTOMER_AI_ENABLED:'false',CUSTOMER_AUTH_ENABLED:'false',PROTOTYPE_AI_ENABLED:'true',AI:{run:async(_,args)=>{messages=args.messages;return {response:'ok'};}}});const r=await onRequestPost({request:request({useBusinessProfile:true,profile:{name:'PRIVATE_TEST_MARKER',aiPersonalization:true}}),env:s.env});assert.equal(r.status,200);assert.ok(!JSON.stringify(messages).includes('PRIVATE_TEST_MARKER'));});

// Regression: even a correct synthetic legacy password and configured search key
// cannot reach either upstream provider while customer AI is disabled.
for(const [name,extra] of [
 ['no explicit prototype opt-in',{CUSTOMER_AUTH_ENABLED:'false',PROTOTYPE_AI_ENABLED:undefined}],
 ['prototype explicitly disabled',{CUSTOMER_AUTH_ENABLED:'false',PROTOTYPE_AI_ENABLED:'false'}],
 ['customer authentication on',{CUSTOMER_AUTH_ENABLED:'true',PROTOTYPE_AI_ENABLED:'true'}],
 ['pilot admission on',{CUSTOMER_AUTH_ENABLED:'false',CUSTOMER_PILOT_ENABLED:'true',PROTOTYPE_AI_ENABLED:'true'}],
 ['OIDC login on',{CUSTOMER_AUTH_ENABLED:'false',OIDC_LOGIN_ENABLED:'true',PROTOTYPE_AI_ENABLED:'true'}],
 ['production pilot flags with stale password',{CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',OIDC_LOGIN_ENABLED:'true'}],
 ['production pilot flags with accidental prototype opt-in',{CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',PROTOTYPE_AI_ENABLED:'true'}]
]){
 test('disabled customer AI denies legacy provider access: '+name,async(t)=>{
  let searches=0;
  t.mock.method(globalThis,'fetch',async()=>{searches++;throw Error('unexpected search provider call');});
  const s=setup({CUSTOMER_AI_ENABLED:undefined,TAVILY_API_KEY:'synthetic-only',...extra});
  for(const webSearch of [false,true]){
   const r=await onRequestPost({request:request({webSearch}),env:s.env});
   assert.equal(r.status,503);
   assert.deepEqual(await r.json(),{error:'AI service is not enabled.'});
   assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
  assert.equal(s.calls(),0);
  assert.equal(searches,0);
 });
}
test('disabled AI cannot fall back to prototype when customer mode is on',async()=>{
 const s=setup({CUSTOMER_AI_ENABLED:'false',PROTOTYPE_AI_ENABLED:'true'});
 const r=await onRequestPost({request:request(),env:s.env});
 assert.equal(r.status,503);
 assert.equal(s.calls(),0);
});


// Malformed configuration must be distinguishable from exhausted allowance, must
// not leak the policy, and must not consume a slot or reach either provider.
test('customer AI refuses invalid policy before any entitlement or reservation query',async t=>{
 let searches=0;
 t.mock.method(globalThis,'fetch',async()=>{searches++;throw Error('unexpected provider call');});
 const good={aiCostMicros:10,searchCostMicros:20,platformCeiling:100,requestsPerMinute:10,plans:{free:{ai:1,search:0,costMicros:10}}};
 const bad=[undefined,'','{broken secret marker','null','[]',JSON.stringify({...good,plans:[]}),JSON.stringify({...good,plans:{}}),JSON.stringify({...good,requestsPerMinute:0}),JSON.stringify({...good,aiCostMicros:Number.MAX_SAFE_INTEGER}),JSON.stringify({...good,plans:{free:{ai:1,search:0}}}),JSON.stringify({...good,plans:{...good.plans,business:{ai:1,search:-1,costMicros:20}}})];
 for(const CUSTOMER_AI_POLICY of bad){
  let reads=0;
  const DB={prepare(query){
   reads++;assert.match(query,/FROM account_sessions/);
   return {bind:()=>({first:async()=>({account_id:'fictional-account'})})};
  }};
  const s=setup({DB,CUSTOMER_AI_POLICY,TAVILY_API_KEY:'synthetic-only'});
  for(const webSearch of [false,true]){
   const req=request({webSearch});
   req.headers.set('Cookie','__Host-bc_session='+'a'.repeat(64));
   const r=await onRequestPost({request:req,env:s.env});
   assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'Customer AI unavailable.'});
   assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
  assert.equal(reads,2);assert.equal(s.calls(),0);
 }
 assert.equal(searches,0);
});

// A failed or ambiguous rate reservation is service unavailability, not quota
// exhaustion. Neither provider nor the spending reservation may be reached.
test('customer AI requires a confirmed rate slot before any provider call',async t=>{
 const policy={aiCostMicros:10,searchCostMicros:20,platformCeiling:100,requestsPerMinute:3,plans:{free:{ai:10,search:10,costMicros:100}}};
 let searches=0;
 t.mock.method(globalThis,'fetch',async()=>{searches++;throw Error('unexpected provider call');});
 for(const [rateResult,status] of [[{success:true,results:[]},429],[{success:false,results:[]},503],[{meta:{changes:1}},503],[{success:true,results:[{scope:'wrong',window_start:0,requests:1}]},503],[new Error('database unavailable'),503]]){
  let rateQueries=0,unexpectedQueries=0;
  const DB={prepare(query){return {bind(...args){
   if(query.includes('FROM account_sessions'))return {first:async()=>({account_id:'fictional-account'})};
   if(query.includes('FROM memberships'))return {first:async()=>({role:'owner'})};
   if(query.includes('FROM account_restrictions'))return {all:async()=>({success:true,results:[]})};
   if(query.includes('FROM billing_accounts'))return {first:async()=>null};
   if(query.startsWith('INSERT INTO request_windows')){
    rateQueries++;assert.equal(args[0],'ai:fictional-account');
    return {run:async()=>{if(rateResult instanceof Error)throw rateResult;return rateResult;}};
   }
   unexpectedQueries++;throw Error('unexpected spending reservation');
  }};}};
  const s=setup({DB,CUSTOMER_AI_POLICY:JSON.stringify(policy),TAVILY_API_KEY:'synthetic-only'});
  for(const webSearch of [false,true]){
   const req=request({webSearch});
   req.headers.set('Cookie','__Host-bc_session='+'a'.repeat(64));
   const r=await onRequestPost({request:req,env:s.env});
   assert.equal(r.status,status);
   assert.deepEqual(await r.json(),{error:status===429?'AI allowance or request limit reached.':'Customer AI unavailable.'});
   assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
  assert.equal(rateQueries,2);assert.equal(unexpectedQueries,0);assert.equal(s.calls(),0);
 }
 assert.equal(searches,0);
});
