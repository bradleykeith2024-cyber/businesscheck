import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {sessionHash} from '../server-preparation/sessions.js';
import {sandboxReturnUrl} from '../server-preparation/stripe-return-url.js';
import {onRequestGet,onRequestPost} from '../functions/api/payment-sandbox.js';
import {onRequestPost as webhook} from '../functions/api/stripe-webhook-sandbox.js';
const origin='https://businesscheck-staging.pages.dev',secret='sk_test_example',signing='whsec_example';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const now=Math.floor(Date.now()/1000),tokens={a:'a'.repeat(64),b:'b'.repeat(64)};
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Test A'),('w2','Test B'); INSERT INTO memberships VALUES('w1','a','owner'),('w1','b','member'),('w2','b','owner');");
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),id,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>({success:true,meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}};
 sql.prepare("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')").run(origin);
 const env={PAYMENT_SANDBOX_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',DB,PAYMENT_SANDBOX_ORIGIN:origin,STRIPE_TEST_SECRET:secret,STRIPE_TEST_WEBHOOK_SECRET:signing,PAYMENT_SANDBOX_TIPS:'true',PAYMENT_SANDBOX_POLICY:JSON.stringify({enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_test'}}})};
 function call({account='a',body,host=origin,requestOrigin=origin,override={},raw}={}){
  const headers={Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})};
  const post=body!==undefined||raw!==undefined;
  return (post?onRequestPost:onRequestGet)({request:new Request(host+'/api/payment-sandbox',{method:post?'POST':'GET',headers,...(post?{body:raw??JSON.stringify(body)}:{})}),env:{...env,...override}});
 }
 function eventRequest(event,signatureOverride){
  const body=JSON.stringify(event),signature=signatureOverride??'t='+now+',v1='+createHmac('sha256',signing).update(now+'.'+body).digest('hex');
  return webhook({request:new Request(origin+'/api/stripe-webhook-sandbox',{method:'POST',headers:{'Stripe-Signature':signature},body}),env});
 }
 return {sql,now,call,eventRequest,DB};
}
test('sandbox refuses production, live keys, missing configuration and unmarked database',async t=>{
 const {call,sql}=await fixture(t);
 for(const args of [{host:'https://businesscheck.pages.dev',override:{PAYMENT_SANDBOX_ORIGIN:'https://businesscheck.pages.dev'}},{override:{STRIPE_TEST_SECRET:'sk_live_example'}},{override:{PAYMENT_SANDBOX_ENABLED:'false'}},{override:{DB:undefined}}])assert.equal((await call(args)).status,503);
 sql.exec('DELETE FROM payment_sandbox_environment');assert.equal((await call()).status,503);
 assert.throws(()=>sandboxReturnUrl('https://businesscheck.pages.dev'));assert.throws(()=>sandboxReturnUrl(origin+'/redirect'));
 assert.equal(sandboxReturnUrl(origin),origin+'/payment-sandbox.html');
});
test('only owners see their own checkout options, with no provider identifiers',async t=>{
 const {call}=await fixture(t);
 const r=await call();assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const d=await r.json();assert.deepEqual(d.plans,[{plan:'professional',amountMinor:1500}]);assert.deepEqual(d.workspaces.map(w=>w.id),['w1']);assert.equal(d.testMode,true);assert.ok(!JSON.stringify(d).includes('price_test'));
 assert.deepEqual((await (await call({account:'b'})).json()).workspaces.map(w=>w.id),['w2']);
 assert.equal((await call({account:null})).status,401);
});
test('unauthorized requests, cross-origin posts and invalid bodies cannot create checkout',async t=>{
 const {call,sql}=await fixture(t);
 const body={workspace:'w1',action:'subscription',plan:'professional'};
 assert.equal((await call({account:'b',body})).status,409);
 assert.equal((await call({account:null,body})).status,401);
 assert.equal((await call({requestOrigin:'https://other.example',body})).status,403);
 assert.equal((await call({raw:'x'.repeat(2049)})).status,400);
 assert.equal((await call({body:{workspace:'w1',action:'tip',amountMinor:500,consent:false}})).status,409);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM checkout_attempts').get().n,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM tip_attempts').get().n,0);
});
test('authenticated checkout reserves once, uses approved price and returns to staging',async t=>{
 const {call,sql}=await fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  calls++;
  if(url.endsWith('/prices/price_test'))return Response.json({id:'price_test',object:'price',livemode:false,active:true,type:'recurring',currency:'usd',unit_amount:1500,recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit'});
  assert.ok(url.endsWith('/checkout/sessions'));const p=new URLSearchParams(options.body);
  assert.equal(p.get('line_items[0][price]'),'price_test');assert.equal(p.get('success_url'),origin+'/payment-sandbox.html');assert.equal(p.get('cancel_url'),origin+'/payment-sandbox.html');
  const id=p.get('client_reference_id');assert.equal(options.headers['Idempotency-Key'],'businesscheck/checkout/'+id);
  return Response.json({id:'cs_test_mock',object:'checkout.session',livemode:false,status:'open',mode:'subscription',client_reference_id:id,metadata:{workspace_id:'w1'},amount_total:1500,currency:'usd',url:'https://checkout.stripe.com/c/pay/cs_test_mock'});
 });
 const body={workspace:'w1',action:'subscription',plan:'professional',amountMinor:1};
 const r=await call({body});assert.equal(r.status,200);assert.equal((await r.json()).testMode,true);
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'open');
 assert.equal((await call({body})).status,409);assert.equal(calls,2);
});
test('signed webhook replay is acknowledged; invalid or live event is rejected',async t=>{
 const {sql,now,eventRequest}=await fixture(t);
 const event={object:'event',id:'evt_test',created:now,livemode:false,type:'checkout.session.completed',data:{object:{id:'cs_test_mock'}}};
 sql.prepare('INSERT INTO billing_events(provider_event_id,event_type) VALUES(?,?)').run(event.id,'test');
 assert.equal((await eventRequest(event,'invalid')).status,400);
 assert.equal((await eventRequest({...event,livemode:true})).status,400);
 const r=await eventRequest(event);assert.equal(r.status,200);assert.deepEqual(await r.json(),{received:true,replayed:true});
});
test('unsupported signed events are ignored, unrecognized completed checkouts require reconciliation',async t=>{
 const {now,eventRequest}=await fixture(t);
 const event={object:'event',id:'evt_unknown',created:now,livemode:false,type:'unknown.event',data:{object:{id:'cs_test_mock'}}};
 assert.deepEqual(await (await eventRequest(event)).json(),{received:true,ignored:true});
 assert.equal((await eventRequest({...event,type:'checkout.session.completed'})).status,503);
});
