import {onRequestGet as pilotFeedbackGet,onRequestPost as pilotFeedbackPost} from '../functions/api/pilot-feedback.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {sessionHash} from '../server-preparation/sessions.js';
import {sandboxReturnUrl,verifiedHostedCheckoutUrl} from '../server-preparation/stripe-return-url.js';
import {onRequestGet,onRequestPost} from '../functions/api/payment-sandbox.js';
import {onRequestPost as webhook} from '../functions/api/stripe-webhook-sandbox.js';
import {onRequestGet as refundGet,onRequestPost as refundPost} from '../functions/api/refund-sandbox.js';
import {onRequestGet as fraudGet,onRequestPost as fraudPost} from '../functions/api/fraud-sandbox.js';
import {onRequestGet as reconciliationGet,onRequestPost as reconciliationPost} from '../functions/api/reconciliation-sandbox.js';
import {onRequestGet as readinessGet,stagingChecks} from '../functions/api/staging-readiness.js';
const origin='https://businesscheck-staging.pages.dev',secret='sk_test_example',signing='whsec_example';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const now=Math.floor(Date.now()/1000),tokens={a:'a'.repeat(64),b:'b'.repeat(64)};
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Test A'),('w2','Test B'); INSERT INTO memberships VALUES('w1','a','owner'),('w1','b','member'),('w2','b','owner');");
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),id,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>{
   // Model D1's trigger-inclusive change count and returned rows using real
   // SQLite migrations, not a mock change count of one for every insert.
   const before=sql.prepare('SELECT total_changes() AS n').get().n;
   const statement=sql.prepare(query);
   const results=/\bRETURNING\b/i.test(query)?statement.all(...args):(statement.run(...args),[]);
   return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};
  }};}};}};
 sql.prepare("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')").run(origin);
 const legacyPricePolicy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_test'}}};
 const env={PAYMENT_SANDBOX_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',DB,PAYMENT_SANDBOX_ORIGIN:origin,STRIPE_TEST_SECRET:secret,STRIPE_TEST_WEBHOOK_SECRET:signing,PAYMENT_SANDBOX_TIPS:'true',PAYMENT_SANDBOX_POLICY:JSON.stringify({...legacyPricePolicy,prices:{...legacyPricePolicy.prices,business:{amountMinor:1900,providerPriceId:'price_business'}}})};
 function call({account='a',body,host=origin,requestOrigin=origin,override={},raw}={}){
  const headers={Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})};
  const post=body!==undefined||raw!==undefined;
  return (post?onRequestPost:onRequestGet)({request:new Request(host+'/api/payment-sandbox',{method:post?'POST':'GET',headers,...(post?{body:raw??JSON.stringify(body)}:{})}),env:{...env,...override}});
 }
 function eventRequest(event,signatureOverride,override={},host=origin){
  const body=JSON.stringify(event),signature=signatureOverride??'t='+now+',v1='+createHmac('sha256',signing).update(now+'.'+body).digest('hex');
  return webhook({request:new Request(host+'/api/stripe-webhook-sandbox',{method:'POST',headers:{'Stripe-Signature':signature},body}),env:{...env,...override}});
 }
 function adminCall({kind='fraud',account='b',body,query='',override={},requestOrigin=origin}={}){
  const post=body!==undefined,handler=kind==='refund'?(post?refundPost:refundGet):(post?fraudPost:fraudGet);
  return handler({request:new Request(origin+'/api/'+kind+'-sandbox'+query,{method:post?'POST':'GET',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})},...(post?{body:JSON.stringify(body)}:{})}),env:{...env,PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["b"]',...override}});
 }
 function readiness({account='b',override={},host=origin,query=''}={}){
  return readinessGet({request:new Request(host+'/api/staging-readiness'+query,{headers:account?{Cookie:'__Host-bc_session='+tokens[account]}:{}}),env:{...env,PAYMENT_SANDBOX_POLICY:JSON.stringify(legacyPricePolicy),PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["b"]',...override}});
 }
 function reconciliation({account='b',query='',override={},body,requestOrigin=origin}={}){
  const post=body!==undefined;
  return (post?reconciliationPost:reconciliationGet)({request:new Request(origin+'/api/reconciliation-sandbox'+query,{method:post?'POST':'GET',headers:{...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{}),...(post?{Origin:requestOrigin,'Content-Type':'application/json'}:{})},...(post?{body:JSON.stringify(body)}:{})}),env:{...env,PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["b"]',...override}});
 }
 return {sql,now,call,eventRequest,DB,adminCall,readiness,reconciliation};
}
test('sandbox refuses production, live keys, missing configuration and unmarked database',async t=>{
 const {call,sql}=await fixture(t);
 for(const args of [{host:'https://businesscheck.pages.dev',override:{PAYMENT_SANDBOX_ORIGIN:'https://businesscheck.pages.dev'}},{override:{STRIPE_TEST_SECRET:'sk_live_example'}},{override:{PAYMENT_SANDBOX_ENABLED:'false'}},{override:{DB:undefined}}])assert.equal((await call(args)).status,503);
 sql.exec('DELETE FROM payment_sandbox_environment');assert.equal((await call()).status,503);
 assert.throws(()=>sandboxReturnUrl('https://businesscheck.pages.dev'));assert.throws(()=>sandboxReturnUrl(origin+'/redirect'));
 assert.equal(sandboxReturnUrl(origin),origin+'/payment-sandbox.html');
});
test('Stripe-hosted checkout accepts both observed routes only with the exact test session',()=>{
 const id='cs_test_expected';
 for(const path of ['/c/pay/','/g/pay/']){
  const u='https://checkout.stripe.com'+path+id+'#test_fragment';
  assert.equal(verifiedHostedCheckoutUrl(u,id),u);
 }
 for(const u of ['https://checkout.stripe.com/g/pay/cs_test_other','https://checkout.stripe.com/c/pay/'+id+'suffix','https://checkout.stripe.com/g/pay/'+id+'/extra','https://checkout.stripe.com.example.test/g/pay/'+id,'https://user:pass@checkout.stripe.com/g/pay/'+id,'http://checkout.stripe.com/g/pay/'+id,'https://checkout.stripe.com/other/'+id]){
  assert.throws(()=>verifiedHostedCheckoutUrl(u,id));
 }
 assert.throws(()=>verifiedHostedCheckoutUrl('https://checkout.stripe.com/g/pay/cs_live_x','cs_live_x'));
});
test('only owners see their own checkout options, with no provider identifiers',async t=>{
 const {call}=await fixture(t);
 const r=await call();assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const d=await r.json();assert.deepEqual(d.plans,[{plan:'business',amountMinor:1900}]);assert.deepEqual(d.workspaces.map(w=>w.id),['w1']);assert.equal(d.testMode,true);assert.ok(!JSON.stringify(d).includes('price_test'));assert.ok(!JSON.stringify(d).includes('price_business'));
 assert.deepEqual((await (await call({account:'b'})).json()).workspaces.map(w=>w.id),['w2']);
 assert.equal((await call({account:null})).status,401);
});
test('Professional is hidden and cannot create a new sandbox checkout, while both launch plans are offered',async t=>{
 const {call,sql}=await fixture(t);
 const policy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:100,providerPriceId:'price_legacy'},business:{amountMinor:1900,providerPriceId:'price_business'},business_plus:{amountMinor:4900,providerPriceId:'price_pro'}}};
 const override={PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)};
 t.mock.method(globalThis,'fetch',async()=>assert.fail('retired plan must not contact Stripe'));
 const view=await (await call({override})).json();
 assert.deepEqual(view.plans,[{plan:'business',amountMinor:1900},{plan:'business_plus',amountMinor:4900}]);
 assert.equal((await call({body:{workspace:'w1',action:'subscription',plan:'professional'},override})).status,409);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM checkout_attempts').get().n,0);
 const legacyOnly={PAYMENT_SANDBOX_POLICY:JSON.stringify({...policy,prices:{professional:policy.prices.professional}})};
 const legacyView=await (await call({override:legacyOnly})).json();
 assert.deepEqual(legacyView.plans,[]);assert.equal(legacyView.workspaces[0].checkoutAvailable,false);
});
test('unauthorized requests, cross-origin posts and invalid bodies cannot create checkout',async t=>{
 const {call,sql}=await fixture(t);
 const body={workspace:'w1',action:'subscription',plan:'business'};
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
  calls++;assert.equal(options.redirect,'manual');
  if(url.endsWith('/prices/price_business'))return Response.json({id:'price_business',object:'price',livemode:false,active:true,type:'recurring',currency:'usd',unit_amount:1900,recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit'});
  assert.ok(url.endsWith('/checkout/sessions'));const p=new URLSearchParams(options.body);
  assert.equal(p.get('line_items[0][price]'),'price_business');assert.equal(p.get('success_url'),origin+'/payment-sandbox.html');assert.equal(p.get('cancel_url'),origin+'/payment-sandbox.html');
  const id=p.get('client_reference_id');assert.equal(options.headers['Idempotency-Key'],'businesscheck/checkout/'+id);
  return Response.json({id:'cs_test_mock',object:'checkout.session',livemode:false,status:'open',mode:'subscription',client_reference_id:id,metadata:{workspace_id:'w1'},amount_total:1900,currency:'usd',url:'https://checkout.stripe.com/g/pay/cs_test_mock#test_fragment'});
 });
 const body={workspace:'w1',action:'subscription',plan:'business',amountMinor:1};
 const r=await call({body});assert.equal(r.status,200);const result=await r.json();assert.equal(result.testMode,true);assert.equal(result.url,'https://checkout.stripe.com/g/pay/cs_test_mock#test_fragment');
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'open');
 assert.equal((await call({body})).status,409);assert.equal(calls,2);
});
const approvedBusinessPrice={id:'price_business',object:'price',livemode:false,active:true,type:'recurring',currency:'usd',unit_amount:1900,recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit'};
test('read-only price failure records a failed attempt without calling checkout POST, and permits a new preflight',async t=>{
 const {call,sql}=await fixture(t);let reject=true,gets=0,posts=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  if(options.method==='GET'){gets++;assert.ok(url.endsWith('/prices/price_business'));return reject?new Response('provider detail must not be returned',{status:404}):Response.json(approvedBusinessPrice);}
  posts++;const id=new URLSearchParams(options.body).get('client_reference_id');
  return Response.json({id:'cs_test_retry',object:'checkout.session',livemode:false,status:'open',mode:'subscription',client_reference_id:id,metadata:{workspace_id:'w1'},amount_total:1900,currency:'usd',url:'https://checkout.stripe.com/c/pay/cs_test_retry'});
 });
 const body={workspace:'w1',action:'subscription',plan:'business'};
 const failure=await call({body});assert.equal(failure.status,503);assert.deepEqual(await failure.json(),{error:'Test checkout configuration unavailable.'});
 assert.deepEqual(sql.prepare('SELECT state,provider_session_id FROM checkout_attempts').all().map(r=>({...r})),[{state:'failed',provider_session_id:null}]);assert.equal(posts,0);assert.equal(gets,1);
 reject=false;assert.equal((await call({body})).status,200);assert.equal(posts,1);assert.equal(gets,2);
 assert.deepEqual(sql.prepare('SELECT state FROM checkout_attempts ORDER BY state').all().map(r=>r.state),['failed','open']);assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});
test('Cloudflare-compatible Stripe transport rejects preflight redirects without sending a checkout POST',async t=>{
 const {call,sql}=await fixture(t);let requests=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  requests++;assert.equal(options.redirect,'manual');assert.equal(options.method,'GET');assert.equal(new URL(url).origin,'https://api.stripe.com');
  return new Response(null,{status:302,headers:{Location:'https://untrusted.example/redirect'}});
 });
 const r=await call({body:{workspace:'w1',action:'subscription',plan:'business'}});
 assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'Test checkout configuration unavailable.'});
 assert.equal(requests,1);assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'failed');
});
test('Stripe checkout POST redirect remains uncertain and cannot be retried',async t=>{
 const {call,sql}=await fixture(t);let gets=0,posts=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(options.redirect,'manual');assert.equal(new URL(url).origin,'https://api.stripe.com');
  if(options.method==='GET'){gets++;return Response.json(approvedBusinessPrice);}
  posts++;return new Response(null,{status:307,headers:{Location:'https://untrusted.example/redirect'}});
 });
 const body={workspace:'w1',action:'subscription',plan:'business'};
 assert.equal((await call({body})).status,503);assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
 assert.equal((await call({body})).status,409);assert.equal(gets,1);assert.equal(posts,1);assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});
test('a mismatched read-only test price is failed safely before Stripe session creation',async t=>{
 const {call,sql}=await fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{calls++;assert.equal(options.method,'GET');return Response.json({...approvedBusinessPrice,unit_amount:1});});
 assert.equal((await call({body:{workspace:'w1',action:'subscription',plan:'business'}})).status,503);
 assert.equal(calls,1);assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'failed');
});
test('a failed database write during price preflight keeps the reservation blocked',async t=>{
 const {call,sql,DB}=await fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{calls++;assert.equal(options.method,'GET');return new Response('bad price',{status:404});});
 const brokenDB={prepare(query){if(query.startsWith('UPDATE checkout_attempts SET state='))return {bind(){return {run:async()=>({success:false})};}};return DB.prepare(query);}};
 const body={workspace:'w1',action:'subscription',plan:'business'};
 const r=await call({body,override:{DB:brokenDB}});assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'Checkout requires reconciliation.'});
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'creating');assert.equal((await call({body})).status,409);assert.equal(calls,1);
});
test('ambiguous session creation after successful price preflight remains blocked for reconciliation',async t=>{
 const {call,sql}=await fixture(t);let gets=0,posts=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{if(options.method==='GET'){gets++;return Response.json(approvedBusinessPrice);}posts++;throw Error('simulated transport interruption');});
 const body={workspace:'w1',action:'subscription',plan:'business'};
 const failure=await call({body});assert.equal(failure.status,503);assert.deepEqual(await failure.json(),{error:'Checkout requires reconciliation.'});
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');assert.equal((await call({body})).status,409);assert.equal(gets,1);assert.equal(posts,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});
test('a pre-existing uncertain reservation is never released by the new read-only preflight',async t=>{
 const {call,sql,now}=await fixture(t);let calls=0;
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES('old_attempt','w1','a','professional','price_test',1500,'uncertain',?,?)").run(now-60,now-60);
 t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected');});
 assert.equal((await call({body:{workspace:'w1',action:'subscription',plan:'business'}})).status,409);
 assert.equal(calls,0);assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
});
const approvedStripePrice={...approvedBusinessPrice,id:'price_test',unit_amount:1500};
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

test('signed recurring invoice extends the matching UUID workspace once and rejects unsafe snapshots',async t=>{
 const {sql,now,eventRequest}=await fixture(t);
 const workspace='11111111-2222-4333-8444-555555555555',attempt='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
 const start=now-30,end=start+2592000,initial=start-2592000;
 sql.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(workspace,'Renewal fixture');
 sql.prepare("INSERT INTO memberships VALUES(?,?,'owner')").run(workspace,'a');
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,'a','professional','price_test',1500,'open','cs_test_renewal',?,?)").run(attempt,workspace,initial-60,initial-60);
 sql.prepare("INSERT INTO initial_subscription_activations VALUES(?,'evt_initial','pi_initial','cus_renewal','sub_renewal',?,?,?)").run(attempt,initial,start,initial+10);
 const list=x=>({has_more:false,data:[x]});
 const sub={id:'sub_renewal',object:'subscription',livemode:false,status:'active',customer:'cus_renewal',latest_invoice:'in_renewal',metadata:{purpose:'subscription',checkout_id:attempt,workspace_id:workspace},items:list({id:'si_renewal',quantity:1,current_period_start:start,current_period_end:end,price:{id:'price_test',livemode:false,currency:'usd',unit_amount:1500,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}})};
 const inv={id:'in_renewal',object:'invoice',livemode:false,customer:'cus_renewal',parent:{type:'subscription_details',subscription_details:{subscription:sub.id}},billing_reason:'subscription_cycle',status:'paid',currency:'usd',amount_paid:1500,total:1500,amount_remaining:0,post_payment_credit_notes_amount:0,lines:list({amount:1500,quantity:1,parent:{subscription_item_details:{subscription_item:'si_renewal',proration:false}},pricing:{price_details:{price:'price_test'}},period:{start,end}})};
 const pay={object:'invoice_payment',livemode:false,invoice:inv.id,status:'paid',currency:'usd',amount_paid:1500,payment:{type:'payment_intent',payment_intent:'pi_renewal'},status_transitions:{paid_at:start}};
 const pi={id:'pi_renewal',object:'payment_intent',livemode:false,status:'succeeded',customer:'cus_renewal',currency:'usd',amount_received:1500,latest_charge:'ch_renewal'};
 const charge={id:'ch_renewal',object:'charge',livemode:false,payment_intent:pi.id,customer:'cus_renewal',currency:'usd',amount:1500,amount_captured:1500,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}};
 const objects={'/v1/invoices/in_renewal':inv,'/v1/subscriptions/sub_renewal':sub,'/v1/invoice_payments':list(pay),'/v1/payment_intents/pi_renewal':pi,'/v1/charges/ch_renewal':charge};
 let reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');
  assert.equal(options.method??'GET','GET');assert.equal(options.headers.Authorization,'Bearer '+secret);
  assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');assert.equal(options.redirect,'manual');
  if(u.pathname==='/v1/invoice_payments'){assert.equal(u.searchParams.get('invoice'),inv.id);assert.equal(u.searchParams.get('status'),'paid');}
  assert.ok(objects[u.pathname],u.pathname);return Response.json(objects[u.pathname]);
 });
 const event={id:'evt_renewal',object:'event',created:now,livemode:false,type:'invoice.paid',data:{object:{id:inv.id}}};
 const period=()=>sql.prepare('SELECT period_end FROM billing_accounts WHERE workspace_id=?').get(workspace).period_end;
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 const other=()=>sql.prepare('SELECT * FROM billing_accounts WHERE workspace_id<>? ORDER BY workspace_id').all(workspace);
 const untouched=other(),ledgerBefore=count('payment_ledger'),eventsBefore=count('billing_events');
 function unchanged(){assert.equal(period(),start);assert.equal(count('subscription_renewals'),0);assert.equal(count('payment_ledger'),ledgerBefore);assert.equal(count('billing_events'),eventsBefore);assert.deepEqual(other(),untouched);}
 assert.equal((await eventRequest(event,'invalid')).status,400);assert.equal(reads,0);unchanged();
 sub.metadata.workspace_id='w2';assert.equal((await eventRequest(event)).status,503);unchanged();sub.metadata.workspace_id=workspace;
 pay.status_transitions.paid_at=now+86400;assert.equal((await eventRequest(event)).status,503);unchanged();pay.status_transitions.paid_at=start;
 charge.refunded=true;assert.equal((await eventRequest(event)).status,503);unchanged();charge.refunded=false;
 const before=reads;
 const paused={PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true'};
 assert.equal((await eventRequest(event,undefined,{PAYMENT_SANDBOX_ENABLED:'false'})).status,503);assert.equal(reads,before);unchanged();
 const response=await eventRequest(event,undefined,paused);assert.equal(response.status,200);assert.deepEqual(await response.json(),{received:true});assert.equal(reads,before+5);
 assert.equal(period(),end);assert.equal(count('subscription_renewals'),1);assert.equal(count('payment_ledger'),ledgerBefore+1);assert.equal(count('billing_events'),eventsBefore+1);assert.deepEqual(other(),untouched);
 const ledger=sql.prepare("SELECT workspace_id,gross_minor,status FROM payment_ledger WHERE provider_payment_id='pi_renewal'").get();
 assert.equal(ledger.workspace_id,workspace);assert.equal(ledger.gross_minor,1500);assert.equal(ledger.status,'succeeded');
 const replayReads=reads;const replay=await eventRequest(event,undefined,paused);assert.equal(replay.status,200);assert.deepEqual(await replay.json(),{received:true,replayed:true});assert.equal(reads,replayReads);
 const duplicate=await eventRequest({...event,id:'evt_renewal_duplicate'},undefined,paused);assert.equal(duplicate.status,200);assert.equal(reads,replayReads+5);
 assert.equal(period(),end);assert.equal(count('subscription_renewals'),1);assert.equal(count('payment_ledger'),ledgerBefore+1);assert.equal(count('billing_events'),eventsBefore+1);assert.deepEqual(other(),untouched);
});

test('fraud admin API rejects anonymous, customer, disabled and cross-origin access',async t=>{
 const {adminCall,sql}=await fixture(t);
 const body={action:'create',accountId:'a',evidenceRef:'case1',category:'account_abuse'};
 assert.equal((await adminCall({account:null})).status,401);
 assert.equal((await adminCall({account:'a'})).status,403);
 assert.equal((await adminCall({override:{PAYMENT_SANDBOX_ADMIN_ENABLED:'false'}})).status,403);
 assert.equal((await adminCall({body,requestOrigin:'https://other.example'})).status,403);
 assert.equal((await adminCall({body:{...body,accountId:'b'}})).status,400);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM fraud_reviews').get().n,0);
});
test('confirmed fraud requires explicit evidence review and revokes only target sessions',async t=>{
 const {adminCall,sql,call}=await fixture(t);
 const created=await adminCall({body:{action:'create',accountId:'a',evidenceRef:'case1',category:'account_abuse'}});
 assert.equal(created.status,201);const {reviewId,restrictionApplied}=await created.json();assert.equal(restrictionApplied,false);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
 const decision={action:'decide',reviewId,outcome:'confirmed'};
 assert.equal((await adminCall({body:decision})).status,400);
 assert.equal((await adminCall({account:'a',body:{...decision,reviewedEvidence:true}})).status,403);
 const applied=await adminCall({body:{...decision,reviewedEvidence:true}});assert.equal(applied.status,200);assert.equal((await applied.json()).restrictionApplied,true);
 assert.equal(sql.prepare("SELECT kind FROM account_restrictions WHERE account_id='a'").get().kind,'permanent');
 assert.equal((await call({account:'a'})).status,401);assert.equal((await call({account:'b'})).status,200);
 assert.equal((await adminCall({body:{...decision,reviewedEvidence:true}})).status,409);
 const history=await (await adminCall({query:'?account=a'})).json();assert.equal(history.reviews[0].outcome,'confirmed');assert.equal(history.restrictions.length,1);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM admin_audit WHERE action='decide_fraud_review'").get().n,1);
});
test('dismissed fraud allegation imposes no restriction',async t=>{
 const {adminCall,sql,call}=await fixture(t);
 const {reviewId}=await (await adminCall({body:{action:'create',accountId:'a',evidenceRef:'case2',category:'other'}})).json();
 const r=await adminCall({body:{action:'decide',reviewId,outcome:'dismissed',reviewedEvidence:true}});
 assert.equal(r.status,200);assert.equal((await r.json()).restrictionApplied,false);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);assert.equal((await call()).status,200);
});
function purchase(sql,now){
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('purchase1','w1','a','professional','price_test',1500,'open','cs_test_purchase',?,?)").run(now-120,now-120);
 sql.prepare("INSERT INTO initial_subscription_activations VALUES('purchase1','evt_purchase','pi_purchase','cus_purchase','sub_purchase',?,?,?)").run(now-110,now-110+2592000,now-100);
}
test('refund request and approval use verified purchaser, server timestamp and separate administrator',async t=>{
 const {adminCall,sql,now}=await fixture(t);purchase(sql,now);
 const body={action:'request',workspace:'w1',purchaseId:'purchase1',category:'satisfaction',requestedAt:0};
 assert.equal((await adminCall({kind:'refund',body})).status,404);
 const created=await adminCall({kind:'refund',account:'a',body});assert.equal(created.status,201);
 const d=await created.json();assert.equal(d.refundSent,false);assert.equal(d.status,'pending');
 assert.ok(sql.prepare('SELECT requested_at FROM customer_refund_requests').get().requested_at>=now);
 assert.equal((await adminCall({kind:'refund',account:'a',body})).status,409);
 const approval={action:'approve',reviewId:d.reviewId,actor:'forged',requestedAt:0};
 assert.equal((await adminCall({kind:'refund',account:'a',body:approval})).status,403);
 assert.equal((await adminCall({kind:'refund',account:'a',body:approval,override:{PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["a","b"]'}})).status,409);
 const approved=await adminCall({kind:'refund',body:approval});assert.equal(approved.status,200);assert.equal((await approved.json()).refundSent,false);
 assert.equal(sql.prepare('SELECT approved_by FROM satisfaction_refund_approvals').get().approved_by,'b');
 assert.equal(sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
 assert.equal((await adminCall({kind:'refund',body:approval})).status,409);
});
test('signed failed payment and cancellation notices preserve verified paid access',async t=>{
 const {sql,now,eventRequest}=await fixture(t);purchase(sql,now);
 const period=now-110+2592000;
 const sub={id:'sub_purchase',object:'subscription',livemode:false,customer:'cus_purchase',status:'past_due',latest_invoice:'in_failed',metadata:{purpose:'subscription',workspace_id:'w1',checkout_id:'purchase1'}};
 const invoice={id:'in_failed',object:'invoice',livemode:false,billing_reason:'subscription_cycle',status:'open',attempted:true,amount_remaining:1500,customer:sub.customer,parent:{type:'subscription_details',subscription_details:{subscription:sub.id}}};
 let reads=0;t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;assert.equal(options.method??'GET','GET');assert.equal(options.headers.Authorization,'Bearer '+secret);
  assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');
  if(url.endsWith('/invoices/in_failed'))return Response.json(invoice);
  assert.ok(url.endsWith('/subscriptions/sub_purchase'));return Response.json(sub);
 });
 const event={id:'evt_failed',object:'event',created:now-2,livemode:false,type:'invoice.payment_failed',data:{object:{id:invoice.id}}};
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 function retained(){const b=sql.prepare("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id='w1'").get();assert.equal(b.plan_key,'professional');assert.equal(b.status,'active');assert.equal(b.period_end,period);assert.equal(count('payment_ledger'),1);assert.equal(count('account_restrictions'),0);}
 assert.equal((await eventRequest(event,'invalid')).status,400);assert.equal(reads,0);
 for(const amount of [undefined,null,0,-1,'1500',1.5]){
  invoice.amount_remaining=amount;assert.equal((await eventRequest(event)).status,503);assert.equal(count('subscription_notices'),0);retained();
 }
 invoice.amount_remaining=1500;sub.metadata.workspace_id='w2';
 assert.equal((await eventRequest(event)).status,503);assert.equal(count('subscription_notices'),0);retained();
 sub.metadata.workspace_id='w1';
 assert.equal((await eventRequest(event)).status,200);assert.equal(count('subscription_notices'),1);retained();
 const before=reads;assert.deepEqual(await (await eventRequest(event)).json(),{received:true,replayed:true});assert.equal(reads,before);
 sub.status='active';sub.cancel_at_period_end=true;
 const update={...event,id:'evt_schedule',created:now-1,type:'customer.subscription.updated',data:{object:{id:sub.id,cancel_at_period_end:true},previous_attributes:{cancel_at_period_end:false}}};
 assert.equal((await eventRequest({...update,id:'evt_stale_schedule',created:now-2})).status,503);assert.equal(count('subscription_notices'),1);retained();
 assert.equal((await eventRequest(update)).status,200);assert.equal(count('subscription_notices'),2);retained();
 sub.cancel_at_period_end=false;
 const reversed={...update,id:'evt_reverse',created:now,data:{object:{id:sub.id,cancel_at_period_end:false},previous_attributes:{cancel_at_period_end:true}}};
 assert.equal((await eventRequest(reversed)).status,200);assert.equal(count('subscription_notices'),3);retained();
 assert.deepEqual(sql.prepare('SELECT kind FROM subscription_notices ORDER BY rowid').all().map(r=>r.kind),['payment_failed','cancel_scheduled','cancel_reversed']);
 sub.status='canceled';sub.ended_at=now;
 const deletion={...event,id:'evt_early_delete',created:now,type:'customer.subscription.deleted',data:{object:{id:sub.id}}};
 assert.equal((await eventRequest(deletion)).status,503);assert.equal(count('subscription_notices'),3);retained();
});
test('signed approved satisfaction refund reconciles exactly once without revoking the first customer session',async t=>{
 const {sql,now,eventRequest,adminCall,call}=await fixture(t);purchase(sql,now);
 const created=await adminCall({kind:'refund',account:'a',body:{action:'request',workspace:'w1',purchaseId:'purchase1',category:'satisfaction'}});
 assert.equal(created.status,201);const {reviewId}=await created.json();
 const approval=await adminCall({kind:'refund',body:{action:'approve',reviewId}});assert.equal(approval.status,200);
 const approved=sql.prepare('SELECT approved_at FROM satisfaction_refund_approvals').get().approved_at;
 const refund={id:'re_purchase',object:'refund',status:'succeeded',currency:'usd',payment_intent:'pi_purchase',charge:'ch_purchase',amount:1500,created:approved};
 const pi={id:'pi_purchase',object:'payment_intent',livemode:false,status:'succeeded',customer:'cus_purchase',currency:'usd',amount_received:1500,latest_charge:'ch_purchase'};
 const charge={id:'ch_purchase',object:'charge',livemode:false,customer:'cus_purchase',payment_intent:pi.id,currency:'usd',amount_captured:1500,refunded:true,amount_refunded:1500,disputed:false};
 const sub={id:'sub_purchase',object:'subscription',livemode:false,status:'canceled',customer:'cus_purchase',ended_at:approved,metadata:{workspace_id:'w1',checkout_id:'purchase1',purpose:'subscription'}};
 const objects={'/v1/refunds/re_purchase':refund,'/v1/payment_intents/pi_purchase':pi,'/v1/charges/ch_purchase':charge,'/v1/subscriptions/sub_purchase':sub};
 let reads=0;t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(options.method??'GET','GET');assert.equal(options.headers.Authorization,'Bearer '+secret);
  assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');assert.ok(objects[u.pathname]);return Response.json(objects[u.pathname]);
 });
 const event={id:'evt_refund',object:'event',created:approved,livemode:false,type:'refund.updated',data:{object:{id:refund.id,status:'succeeded'}}};
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 const billing=()=>sql.prepare("SELECT plan_key,status FROM billing_accounts WHERE workspace_id='w1'").get();
 const refunded=()=>sql.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_purchase'").get().refunded_minor;
 const other=()=>sql.prepare("SELECT * FROM billing_accounts WHERE workspace_id='w2'").all(),untouched=other();
 function unchanged(){assert.equal(billing().status,'active');assert.equal(refunded(),0);assert.equal(count('satisfaction_refund_completions'),0);assert.equal(count('account_restrictions'),0);assert.deepEqual(other(),untouched);}
 assert.equal((await eventRequest(event,'invalid')).status,400);assert.equal(reads,0);unchanged();
 const pending={...event,id:'evt_pending',data:{object:{id:refund.id,status:'pending'}}};
 assert.deepEqual(await (await eventRequest(pending)).json(),{received:true,ignored:true});assert.equal(reads,0);unchanged();
 const deletion={...event,id:'evt_refunded_subscription_deleted',type:'customer.subscription.deleted',data:{object:{id:sub.id}}};
 // The deletion arrives before the full refund has been reconciled.
 assert.equal((await eventRequest(deletion)).status,503);unchanged();
 assert.equal(count('subscription_notices'),0);
 // An absent billing link alone must not count as completed-refund proof.
 sql.exec('SAVEPOINT missing_link');
 try{
  sql.exec("UPDATE billing_accounts SET plan_key='free',status='free',provider_subscription_id=NULL,period_end=NULL WHERE workspace_id='w1'");
  assert.equal((await eventRequest(deletion)).status,503);
 }finally{sql.exec('ROLLBACK TO missing_link; RELEASE missing_link');}
 unchanged();
 refund.amount=1499;assert.equal((await eventRequest(event)).status,503);unchanged();refund.amount=1500;
 sub.status='active';assert.equal((await eventRequest(event)).status,503);unchanged();sub.status='canceled';
 sub.metadata.workspace_id='w2';assert.equal((await eventRequest(event)).status,503);unchanged();sub.metadata.workspace_id='w1';
 assert.equal((await eventRequest(event)).status,200);
 assert.equal(billing().plan_key,'free');assert.equal(billing().status,'free');assert.equal(refunded(),1500);
 assert.equal(count('satisfaction_refund_completions'),1);assert.equal(count('account_restrictions'),1);
 assert.equal(sql.prepare("SELECT kind FROM account_restrictions WHERE account_id='a'").get().kind,'paid_cooldown');
 assert.equal(sql.prepare("SELECT status FROM refund_reviews WHERE id=?").get(reviewId).status,'completed');
 assert.equal((await call({account:'a'})).status,200);assert.equal((await call({account:'b'})).status,200);
 const replayReads=reads;assert.deepEqual(await (await eventRequest(event)).json(),{received:true,replayed:true});assert.equal(reads,replayReads);
 assert.equal((await eventRequest({...event,id:'evt_refund_duplicate'})).status,200);
 assert.equal(count('satisfaction_refund_completions'),1);assert.equal(count('account_restrictions'),1);assert.equal(refunded(),1500);assert.deepEqual(other(),untouched);
 // Once the full refund is recorded, a delayed deletion is safely ignored.
 const tables=['billing_accounts','billing_events','payment_ledger','refund_reviews','satisfaction_refund_completions','account_restrictions','subscription_notices','admin_audit'];
 const state=()=>tables.map(table=>sql.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
 const completedState=state();
 for(const [obj,key,bad] of [[sub,'customer','cus_other'],[sub.metadata,'workspace_id','w2'],[sub.metadata,'checkout_id','other_checkout'],[sub,'status','active'],[sub,'ended_at',approved+1],[sub,'livemode',true]]){
  const original=obj[key];obj[key]=bad;
  assert.equal((await eventRequest(deletion)).status,503);assert.deepEqual(state(),completedState);
  obj[key]=original;
 }
 // A locally inconsistent refund ledger may not be silently acknowledged.
 sql.exec('SAVEPOINT incomplete_refund');
 try{
  sql.exec("UPDATE payment_ledger SET refunded_minor=1499 WHERE provider_payment_id='pi_purchase'");
  assert.equal((await eventRequest(deletion)).status,503);
 }finally{sql.exec('ROLLBACK TO incomplete_refund; RELEASE incomplete_refund');}
 assert.equal((await eventRequest(deletion,'invalid')).status,400);
 for(const id of [deletion.id,deletion.id,'evt_refunded_subscription_deleted_duplicate']){
  const r=await eventRequest({...deletion,id});
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{received:true,ignored:true});
  assert.deepEqual(state(),completedState);
 }
});

test('billing error requests remain individual review and cannot trigger satisfaction penalties',async t=>{
 const {adminCall,sql,now}=await fixture(t);purchase(sql,now);
 const r=await adminCall({kind:'refund',account:'a',body:{action:'request',workspace:'w1',purchaseId:'purchase1',category:'billing_error'}});
 assert.equal(r.status,201);const {reviewId}=await r.json();
 assert.equal((await adminCall({kind:'refund',body:{action:'approve',reviewId}})).status,409);
 assert.equal(sql.prepare('SELECT status FROM refund_reviews').get().status,'pending');
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
});

test('verified expired subscription checkout releases reservation and replay is harmless',async t=>{
 const {sql,now,eventRequest}=await fixture(t);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('expired1','w1','a','professional','price_test',1500,'open','cs_test_expired',?,?)").run(now-120,now-120);
 const session={id:'cs_test_expired',object:'checkout.session',livemode:false,status:'expired',payment_status:'unpaid',subscription:null,payment_intent:null,expires_at:now-10,mode:'subscription',metadata:{purpose:'subscription',checkout_id:'expired1',workspace_id:'w1'},client_reference_id:'expired1',currency:'usd',amount_total:1500};
 t.mock.method(globalThis,'fetch',async url=>{assert.ok(url.endsWith('/checkout/sessions/cs_test_expired'));return Response.json(session);});
 const event={object:'event',id:'evt_expired',created:now,livemode:false,type:'checkout.session.expired',data:{object:{id:session.id}}};
 assert.equal((await eventRequest(event)).status,200);
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'expired');
 assert.equal((await eventRequest(event)).status,200);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('new1','w1','a','professional','price_test',1500,?,?)").run(now,now);
});
test('expired tip must match current unpaid provider state before reservation release',async t=>{
 const {sql,now,eventRequest}=await fixture(t);
 sql.prepare("INSERT INTO tip_attempts(id,workspace_id,account_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('tip1','w1','a',500,'open','cs_test_tip',?,?)").run(now-120,now-120);
 const base={id:'cs_test_tip',object:'checkout.session',livemode:false,status:'expired',payment_status:'unpaid',subscription:null,payment_intent:null,expires_at:now-10,mode:'payment',metadata:{purpose:'tip',tip_id:'tip1',workspace_id:'w1'},client_reference_id:'tip1',currency:'usd',amount_total:500};
 let snapshot=base;t.mock.method(globalThis,'fetch',async()=>Response.json(snapshot));
 const event={object:'event',id:'evt_tip_expired',created:now,livemode:false,type:'checkout.session.expired',data:{object:{id:base.id}}};
 for(const mismatch of [{status:'open'},{payment_status:'paid'},{payment_intent:'pi_pending'},{livemode:true},{amount_total:501},{metadata:{...base.metadata,workspace_id:'w2'}},{expires_at:now+60}]){
  snapshot={...base,...mismatch};assert.equal((await eventRequest(event)).status,503);assert.equal(sql.prepare('SELECT state FROM tip_attempts').get().state,'open');
 }
 snapshot=base;assert.equal((await eventRequest(event)).status,200);
 assert.equal(sql.prepare('SELECT state FROM tip_attempts').get().state,'expired');assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});
test('unknown or uncertain checkout is not released by a signed expiry event',async t=>{
 const {sql,now,eventRequest}=await fixture(t);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES('uncertain1','w1','a','professional','price_test',1500,'uncertain',?,?)").run(now-120,now-120);
 const session={id:'cs_test_unknown',object:'checkout.session',livemode:false,status:'expired',payment_status:'unpaid',subscription:null,payment_intent:null,expires_at:now-10,mode:'subscription',metadata:{purpose:'subscription',checkout_id:'uncertain1',workspace_id:'w1'},client_reference_id:'uncertain1',currency:'usd',amount_total:1500};
 t.mock.method(globalThis,'fetch',async()=>Response.json(session));
 const event={object:'event',id:'evt_uncertain',created:now,livemode:false,type:'checkout.session.expired',data:{object:{id:session.id}}};
 assert.equal((await eventRequest(event)).status,503);
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
});

test('readiness diagnostics are restricted to staging administrators',async t=>{
 const {readiness,sql}=await fixture(t);
 assert.equal((await readiness({account:'a'})).status,403);
 assert.equal((await readiness({account:null})).status,401);
 assert.equal((await readiness({override:{PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'false'}})).status,503);
 assert.equal((await readiness({host:'https://businesscheck.pages.dev',override:{PAYMENT_SANDBOX_ORIGIN:'https://businesscheck.pages.dev'}})).status,503);
 sql.exec('DELETE FROM payment_sandbox_environment');
 assert.equal((await readiness()).status,503);
});
test('readiness reports missing settings while billing is disabled, never exposing secrets',async t=>{
 const {readiness}=await fixture(t);
 const r=await readiness({override:{PAYMENT_SANDBOX_ENABLED:'false',OIDC_CLIENT_SECRET:'private_identity_example'}});
 assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 const d=await r.json();assert.equal(d.scope,'local_configuration_only');assert.equal(d.checks.paymentSandboxEnabled,false);assert.equal(d.checks.stripeTestKey,true);assert.equal(d.configurationComplete,false);assert.equal(d.providerConnectivityVerified,false);assert.equal(d.productionReady,false);
 assert.equal(d.launch.standardTestPricesConfigured,false);assert.equal(d.launch.aiPolicyValid,false);assert.equal(d.launch.standardAllowancesMatchSchedule,false);
 for(const secretValue of ['sk_test_example','whsec_example','private_identity_example','price_test'])assert.ok(!JSON.stringify(d).includes(secretValue));
});
test('Stripe price diagnostics require explicit inspection flag and staging administrator, and are read-only while payment is disabled',async t=>{
 const {readiness,sql}=await fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async (url,options)=>{calls++;assert.equal(options.method,'GET');assert.equal(url,'https://api.stripe.com/v1/prices/price_test');return Response.json(approvedStripePrice);});
 const query='?stripePrices=1',override={PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'};
 assert.equal((await readiness({account:null,query,override})).status,401);
 assert.equal((await readiness({account:'a',query,override})).status,403);
 assert.equal((await readiness({query})).status,503);
 assert.equal((await readiness({query,override:{...override,STRIPE_TEST_SECRET:'sk_live_example'}})).status,200);
 assert.equal((await readiness({query,override,host:'https://businesscheck.pages.dev'})).status,503);
 assert.equal((await readiness({override})).status,200);assert.equal(calls,0);
 const result=await readiness({query,override}),d=await result.json();assert.equal(result.status,200);assert.equal(calls,1);assert.equal(d.scope,'local_configuration_and_test_price_read');assert.equal(d.stripePriceReadVerified,true);assert.deepEqual(d.stripePriceChecks,[{plan:'professional',status:'verified'}]);assert.equal(d.productionReady,false);assert.equal(d.providerConnectivityVerified,false);assert.equal(d.checks.paymentSandboxEnabled,false);
 assert.ok(!JSON.stringify(d).includes('price_test'));assert.ok(!JSON.stringify(d).includes('sk_test_example'));assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_attempts').get().n,0);
});
test('price diagnostics use only fixed outcomes for rejected credentials, absent prices, rate limits, malformed or mismatched test prices',async t=>{
 const {readiness}=await fixture(t);let respond;
 t.mock.method(globalThis,'fetch',async (url,options)=>{assert.equal(options.method,'GET');return respond();});
 const cases=[[()=>new Response('private provider details',{status:401}),'credentials_rejected'],[()=>new Response('private provider details',{status:404}),'price_not_found'],[()=>new Response('private provider details',{status:429}),'provider_rate_limited'],[()=>{throw Error('private network info');},'provider_read_failed'],[()=>Response.json({...approvedStripePrice,livemode:true}),'provider_read_failed'],[()=>Response.json({...approvedStripePrice,unit_amount:999}),'price_mismatch']];
 for(const [fn,status] of cases){respond=fn;const r=await readiness({query:'?stripePrices=1',override:{PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'}});assert.equal(r.status,200);const d=await r.json();assert.deepEqual(d.stripePriceChecks,[{plan:'professional',status}]);assert.equal(d.stripePriceReadVerified,false);assert.ok(!JSON.stringify(d).includes('private'));assert.ok(!JSON.stringify(d).includes('price_test'));}
});
test('configuration checks reject placeholder prices and duplicate price IDs',()=>{
 const policy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_REPLACE_TEST'}}};
 assert.equal(stagingChecks({PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)},origin).checks.stripeTestPrices,false);
 policy.prices.professional.providerPriceId='price_test';policy.prices.business={amountMinor:3900,providerPriceId:'price_test'};
 assert.equal(stagingChecks({PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)},origin).checks.stripeTestPrices,false);
});

test('invalid or ambiguous Stripe price policy is unavailable before any checkout reservation or provider call',async t=>{
 const {call,readiness,sql}=await fixture(t);
 let reads=0;t.mock.method(globalThis,'fetch',async()=>{reads++;assert.fail('Invalid policy must never call Stripe');});
 const base={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_test'}}};
 const cases=[
  {...base,prices:{...base.prices,business:{amountMinor:1500,providerPriceId:'price_test'}}},
  {...base,prices:{...base.prices,business:{amountMinor:3900,providerPriceId:'price_REPLACE_TEST'}}},
  {...base,prices:{...base.prices,business:{amountMinor:0,providerPriceId:'price_other'}}},
  {...base,prices:{...base.prices,unknown:{amountMinor:1500,providerPriceId:'price_other'}}},
  {...base,prices:{professional:{amountMinor:1500,providerPriceId:'not_stripe'}}},
  {...base,prices:[]},{...base,prices:{}},{...base,enabled:false}
 ];
 for(const policy of cases){
  const override={PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)};
  const view=await call({override});assert.equal(view.status,200);
  const data=await view.json();assert.deepEqual(data.plans,[]);assert.equal(data.workspaces[0].checkoutAvailable,false);
  assert.equal((await call({override,body:{workspace:'w1',action:'subscription',plan:'professional'}})).status,503);
  const diag=await readiness({query:'?stripePrices=1',override:{...override,PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'}});
  assert.equal(diag.status,200);const result=await diag.json();assert.equal(result.checks.stripeTestPrices,false);assert.equal(result.stripePriceReadVerified,false);assert.equal(result.stripePriceInspection,'invalid_configuration');
 }
 assert.equal(reads,0);assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_attempts').get().n,0);
 const valid={...base,prices:{...base.prices,business:{amountMinor:1900,providerPriceId:'price_distinct'}}};
 const d=await (await call({override:{PAYMENT_SANDBOX_POLICY:JSON.stringify(valid)}})).json();
 assert.deepEqual(d.plans,[{plan:'business',amountMinor:1900}]);assert.equal(d.workspaces[0].checkoutAvailable,true);
 assert.equal(stagingChecks({PAYMENT_SANDBOX_POLICY:JSON.stringify(valid)},origin).checks.stripeTestPrices,true);
});

test('reconciliation queue is administrator-only and requires isolated staging marker',async t=>{
 const {reconciliation,sql}=await fixture(t);
 assert.equal((await reconciliation({account:'a'})).status,403);
 assert.equal((await reconciliation({account:null})).status,401);
 assert.equal((await reconciliation({override:{PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'false'}})).status,503);
 assert.equal((await reconciliation({query:'?workspace=invalid%20id'})).status,400);
 sql.exec('DELETE FROM payment_sandbox_environment');
 assert.equal((await reconciliation()).status,503);
});
test('reconciliation queue exposes unresolved attempts without changing payment records',async t=>{
 const {reconciliation,sql,now}=await fixture(t);
 const insert=sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES(?,?,?,'professional','price_test',1500,?,?,?)");
 insert.run('uncertain1','w1','a','uncertain',now-60,now-60);
 insert.run('expired2','w2','b','expired',now-120,now-60);
 sql.prepare("INSERT INTO tip_attempts(id,workspace_id,account_id,amount_minor,state,created_at,updated_at) VALUES('tip1','w2','b',500,'creating',?,?)").run(now,now);
 const response=await reconciliation({override:{PAYMENT_SANDBOX_ENABLED:'false'}});
 assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
 const d=await response.json();assert.equal(d.readOnly,true);assert.equal(d.providerStateVerified,false);
 assert.deepEqual(d.queues.subscriptions.records.map(r=>r.id),['uncertain1']);
 assert.deepEqual(d.queues.tips.records.map(r=>r.id),['tip1']);
 const filtered=await (await reconciliation({query:'?workspace=w1'})).json();
 assert.equal(filtered.queues.subscriptions.records.length,1);assert.equal(filtered.queues.tips.records.length,0);
 assert.equal(sql.prepare("SELECT state FROM checkout_attempts WHERE id='uncertain1'").get().state,'uncertain');
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});

test('signed dispute observations preserve subscription and account access and deduplicate events',async t=>{
 const {sql,now,eventRequest,reconciliation,call}=await fixture(t);purchase(sql,now);
 const d={id:'du_test',object:'dispute',livemode:false,charge:'ch_test',payment_intent:'pi_purchase',currency:'usd',amount:1500,status:'needs_response',created:now-10,evidence_details:{due_by:now+86400}};
 const charge={id:'ch_test',object:'charge',livemode:false,payment_intent:'pi_purchase',currency:'usd',amount_captured:1500,captured:true,paid:true};
 let reads=0;t.mock.method(globalThis,'fetch',async url=>{reads++;if(url.endsWith('/disputes/du_test'))return Response.json(d);assert.ok(url.endsWith('/charges/ch_test'));return Response.json(charge);});
 const event={object:'event',id:'evt_dispute1',created:now,livemode:false,type:'charge.dispute.created',data:{object:{id:d.id}}};
 assert.equal((await eventRequest(event,'invalid')).status,400);assert.equal(reads,0);
 assert.equal((await eventRequest(event)).status,200);assert.equal(reads,2);
 assert.equal((await eventRequest(event)).status,200);assert.equal(reads,2);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_dispute_observations').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
 assert.equal(sql.prepare('SELECT status FROM payment_ledger').get().status,'succeeded');
 assert.equal(sql.prepare('SELECT status FROM billing_accounts').get().status,'active');
 assert.equal((await call()).status,200);
 let q=await (await reconciliation()).json();assert.equal(q.queues.disputes.records[0].status,'needs_response');assert.equal(q.queues.disputes.records[0].due_at,now+86400);
 d.status='won';d.evidence_details.due_by=0;
 assert.equal((await eventRequest({...event,id:'evt_dispute2',type:'charge.dispute.closed'})).status,200);
 q=await (await reconciliation()).json();assert.equal(q.queues.disputes.records.length,1);assert.equal(q.queues.disputes.records[0].status,'won');
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_dispute_observations').get().n,2);
});
test('dispute event cannot create observation for unknown or mismatched provider payment',async t=>{
 const {sql,now,eventRequest}=await fixture(t);purchase(sql,now);
 const base={id:'du_test',object:'dispute',livemode:false,charge:'ch_test',payment_intent:'pi_purchase',currency:'usd',amount:1500,status:'needs_response',created:now-10};
 let d=base,charge={id:'ch_test',object:'charge',livemode:false,payment_intent:'pi_purchase',currency:'usd',amount_captured:1500,captured:true,paid:true};
 t.mock.method(globalThis,'fetch',async url=>Response.json(url.endsWith('/disputes/du_test')?d:charge));
 const e={object:'event',id:'evt_invalid_dispute',created:now,livemode:false,type:'charge.dispute.created',data:{object:{id:base.id}}};
 for(const patch of [{payment_intent:'pi_unknown'},{amount:1501},{livemode:true},{status:'unknown'}]){
  d={...base,...patch};assert.equal((await eventRequest(e)).status,503);
 }
 d=base;charge={...charge,payment_intent:'pi_other'};assert.equal((await eventRequest(e)).status,503);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_dispute_observations').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
});

test('administrator checkout inspection verifies stored test session without releasing reservation',async t=>{
 const {sql,now,reconciliation}=await fixture(t);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('inspect1','w1','a','professional','price_test',1500,'open','cs_test_inspect',?,?)").run(now-120,now-120);
 const base={id:'cs_test_inspect',object:'checkout.session',livemode:false,mode:'subscription',metadata:{purpose:'subscription',checkout_id:'inspect1',workspace_id:'w1'},client_reference_id:'inspect1',amount_total:1500,currency:'usd',status:'expired',payment_status:'unpaid',expires_at:now-10,subscription:null,payment_intent:null};
 let snapshot=base,reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{reads++;assert.ok(url.endsWith('/checkout/sessions/cs_test_inspect'));assert.equal(options.method,'GET');return Response.json(snapshot);});
 const query='?kind=subscription&attempt=inspect1',override={PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'};
 assert.equal((await reconciliation({query})).status,503);
 assert.equal((await reconciliation({query,override,account:'a'})).status,403);
 assert.equal(reads,0);
 const r=await reconciliation({query,override});assert.equal(r.status,200);
 const d=await r.json();assert.equal(d.inspection.assessment,'expired_unpaid_observed');assert.equal(d.inspection.readOnly,true);
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'open');
 snapshot={...base,metadata:{...base.metadata,workspace_id:'w2'}};
 assert.equal((await (await reconciliation({query,override})).json()).inspection.providerVerified,false);
 snapshot={...base,status:'complete',payment_status:'paid',subscription:'sub_paid'};
 assert.equal((await (await reconciliation({query,override})).json()).inspection.assessment,'paid_reconciliation_required');
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
});
test('inspection never searches Stripe by guessing an unknown checkout session',async t=>{
 const {sql,now,reconciliation}=await fixture(t);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES('unknown1','w1','a','professional','price_test',1500,'uncertain',?,?)").run(now-120,now-120);
 t.mock.method(globalThis,'fetch',async()=>assert.fail('Unexpected provider lookup'));
 const r=await reconciliation({query:'?kind=subscription&attempt=unknown1',override:{PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'}});
 assert.equal(r.status,200);assert.equal((await r.json()).inspection.assessment,'manual_review_missing_session');
 assert.equal(sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
});

const recoveryFlags={PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ENABLED:'true'};
function recoverFixture(sql,now,kind){
 const tip=kind==='tip',table=tip?'tip_attempts':'checkout_attempts';
 if(tip)sql.prepare("INSERT INTO tip_attempts(id,workspace_id,account_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('recover1','w1','a',500,'open','cs_test_recover',?,?)").run(now-120,now-120);
 else sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('recover1','w1','a','professional','price_test',1500,'open','cs_test_recover',?,?)").run(now-120,now-120);
 return {table,body:{action:'recover_expired',kind,attemptId:'recover1',confirm:true},snapshot:{id:'cs_test_recover',object:'checkout.session',livemode:false,status:'expired',payment_status:'unpaid',mode:tip?'payment':'subscription',metadata:{purpose:kind,[tip?'tip_id':'checkout_id']:'recover1',workspace_id:'w1'},client_reference_id:'recover1',currency:'usd',amount_total:tip?500:1500,expires_at:now-10,subscription:null,payment_intent:null}};
}
for(const kind of ['subscription','tip']){
 test('manual '+kind+' expiry recovery requires authorization and records atomic audit',async t=>{
  const {sql,now,reconciliation}=await fixture(t),{table,body,snapshot}=recoverFixture(sql,now,kind);
  let calls=0;t.mock.method(globalThis,'fetch',async(url,opts)=>{calls++;assert.ok(url.endsWith('/checkout/sessions/cs_test_recover'));assert.equal(opts.method,'GET');return Response.json(snapshot);});
  const request={body,override:recoveryFlags};
  assert.equal((await reconciliation({body})).status,503);
  assert.equal((await reconciliation({...request,account:'a'})).status,403);
  assert.equal((await reconciliation({...request,requestOrigin:'https://example.test'})).status,403);
  assert.equal((await reconciliation({...request,body:{...body,confirm:false}})).status,400);assert.equal(calls,0);
  const r=await reconciliation(request);assert.equal(r.status,200);assert.equal((await r.json()).recovered,true);
  assert.equal(sql.prepare('SELECT state FROM '+table).get().state,'expired');
  assert.equal(sql.prepare('SELECT actor_id FROM checkout_expiry_recoveries').get().actor_id,'b');
  assert.equal(sql.prepare("SELECT count(*) AS n FROM admin_audit WHERE action='recover_expired_checkout'").get().n,1);
  assert.equal((await reconciliation(request)).status,409);assert.equal(calls,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
 });
}
test('recovery refuses paid, active, incomplete and concurrently modified checkout states',async t=>{
 const {sql,now,reconciliation}=await fixture(t),{table,body,snapshot}=recoverFixture(sql,now,'subscription');
 let current=snapshot,change=false;
 t.mock.method(globalThis,'fetch',async()=>{if(change)sql.prepare("UPDATE checkout_attempts SET updated_at=updated_at+1 WHERE id='recover1'").run();return Response.json(current);});
 const req={body,override:recoveryFlags};
 for(const patch of [{status:'open'},{payment_status:'paid'},{payment_intent:'pi_pending'},{subscription:'sub_paid'},{amount_total:1499}]){
  current={...snapshot,...patch};assert.equal((await reconciliation(req)).status,409);assert.equal(sql.prepare('SELECT state FROM '+table).get().state,'open');
 }
 current=snapshot;change=true;assert.equal((await reconciliation(req)).status,409);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_expiry_recoveries').get().n,0);
 assert.equal(sql.prepare('SELECT state FROM '+table).get().state,'open');
});

test('all sandbox administration and payment entry points reject every noncanonical host even with staging flags and a forged marker',async t=>{
 const {sql,DB}=await fixture(t);
 t.mock.method(globalThis,'fetch',async()=>assert.fail('Noncanonical sandbox must not call Stripe'));
 for(const production of ['https://businesscheck.pages.dev','https://businesscheckai.com','https://www.businesscheckai.com','https://unreviewed-test.pages.dev','https://preview.businesscheck-staging.pages.dev']){
 assert.throws(()=>sandboxReturnUrl(production));
 sql.prepare("UPDATE payment_sandbox_environment SET origin=? WHERE id=1").run(production);
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',PAYMENT_SANDBOX_ENABLED:'true',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true',PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["b"]',PAYMENT_SANDBOX_ORIGIN:production,STRIPE_TEST_SECRET:secret,STRIPE_TEST_WEBHOOK_SECRET:signing};
 for(const [route,handler,method] of [
  ['payment-sandbox',onRequestGet,'GET'],['payment-sandbox',onRequestPost,'POST'],
  ['refund-sandbox',refundGet,'GET'],['refund-sandbox',refundPost,'POST'],
  ['fraud-sandbox',fraudGet,'GET'],['fraud-sandbox',fraudPost,'POST'],
  ['reconciliation-sandbox',reconciliationGet,'GET'],['reconciliation-sandbox',reconciliationPost,'POST'],
  ['staging-readiness',readinessGet,'GET'],['stripe-webhook-sandbox',webhook,'POST']
 ]){
  const request=new Request(production+'/api/'+route,{method,headers:{Origin:production,'Content-Type':'application/json',Cookie:'__Host-bc_session='+'b'.repeat(64)},...(method==='POST'?{body:'{}'}:{})});
  const response=await handler({request,env});
  assert.equal(response.status,503,route+' '+method);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
 }
 }
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_expiry_recoveries').get().n,0);
});

test('pilot feedback is voluntary, owner-scoped, replaceable and removable; summary requires administrator access',async t=>{
 const {sql,DB}=await fixture(t);
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["b"]'};
 const feedback={action:'submit',consent:true,profile_completed:true,customer_test_completed:true,quote_test_completed:false,job_test_completed:false,ease:4,return_intent:'yes',payment_interest:'maybe',blocker:'quotes'};
 function request({account='a',query='workspace=w1',body,override={},requestOrigin=origin}={}){
  const post=body!==undefined;
  return (post?pilotFeedbackPost:pilotFeedbackGet)({request:new Request(origin+'/api/pilot-feedback?'+query,{method:post?'POST':'GET',headers:{...(account?{Cookie:'__Host-bc_session='+account.repeat(64)}:{}),...(post?{Origin:requestOrigin,'Content-Type':'application/json'}:{})},...(post?{body:JSON.stringify(body)}:{})}),env:{...env,...override}});
 }
 assert.equal((await request({account:null})).status,401);
 assert.equal((await request({account:'b',body:feedback})).status,403);
 assert.equal((await request({body:feedback,requestOrigin:'https://example.test'})).status,403);
 assert.equal((await request({body:{...feedback,consent:false}})).status,400);
 assert.equal((await request({body:feedback,override:{PILOT_FEEDBACK_ENABLED:'false'}})).status,503);
 assert.equal((await request({body:feedback})).status,200);
 let data=await (await request()).json();assert.equal(data.feedback.profile_completed,true);assert.equal(data.feedback.quote_test_completed,false);
 assert.equal((await request({body:{...feedback,ease:5,quote_test_completed:true}})).status,200);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM pilot_feedback').get().n,1);
 assert.equal((await request({query:'summary=true'})).status,403);
 data=await (await request({account:'b',query:'summary=true'})).json();
 assert.equal(data.summary.responses,1);assert.equal(data.summary.quotes,1);assert.equal(data.summary.average_ease,5);assert.equal(data.selfReported,true);
 assert.equal((await request({body:{action:'clear'}})).status,200);
 assert.equal((await (await request()).json()).feedback,null);
});

test('refund request distinguishes confirmed missing purchase from an unconfirmed storage response',async t=>{
 const {adminCall,sql,now,DB}=await fixture(t);purchase(sql,now);
 const body={action:'request',workspace:'w1',purchaseId:'purchase1',category:'satisfaction'};
 for(const [result,status] of [[{success:true,results:[]},404],[{success:false,results:[]},503],[{meta:{changes:1}},503],[{success:true,results:[{review_id:'wrong',workspace_id:'w1',account_id:'a'}]},503]]){
  const db={prepare(query){if(query.startsWith('INSERT INTO customer_refund_requests'))return {bind:()=>({run:async()=>result})};return DB.prepare(query);}};
  const r=await adminCall({kind:'refund',account:'a',body,override:{DB:db}});
  assert.equal(r.status,status);assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM customer_refund_requests').get().n,0);
 }
 assert.equal((await adminCall({kind:'refund',account:'a',body})).status,201);
});

test('authentication kill switch denies every sandbox entry point even with an existing valid session and enabled flags',async t=>{
 const {sql,DB}=await fixture(t);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM account_sessions WHERE account_id='b' AND revoked_at IS NULL").get().n,1);
 let reads=0,providerCalls=0;
 const trackingDB={prepare(query){reads++;return DB.prepare(query);}};
 t.mock.method(globalThis,'fetch',async()=>{providerCalls++;throw Error('Unexpected provider call');});
 const flags={DB:trackingDB,PAYMENT_SANDBOX_ENABLED:'true',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true',PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["b"]',PAYMENT_SANDBOX_ORIGIN:origin,STRIPE_TEST_SECRET:secret,STRIPE_TEST_WEBHOOK_SECRET:signing};
 const endpoints=[
  ['payment-sandbox',onRequestGet,'GET'],['payment-sandbox',onRequestPost,'POST'],
  ['refund-sandbox?admin=true',refundGet,'GET'],['refund-sandbox',refundPost,'POST'],
  ['fraud-sandbox',fraudGet,'GET'],['fraud-sandbox',fraudPost,'POST'],
  ['reconciliation-sandbox',reconciliationGet,'GET'],['reconciliation-sandbox?kind=subscription&attempt=known',reconciliationGet,'GET'],
  ['reconciliation-sandbox',reconciliationPost,'POST'],
  ['staging-readiness',readinessGet,'GET'],['staging-readiness?stripePrices=1',readinessGet,'GET'],
  ['stripe-webhook-sandbox',webhook,'POST']
 ];
 for(const CUSTOMER_AUTH_ENABLED of [undefined,'false','TRUE',true]){
  for(const [route,handler,method] of endpoints){
   const request=new Request(origin+'/api/'+route,{method,headers:{Origin:origin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+'b'.repeat(64)},...(method==='POST'?{body:'{}'}:{})});
   const r=await handler({request,env:{...flags,CUSTOMER_AUTH_ENABLED}});
   assert.equal(r.status,503,route+' '+method);
   assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
 }
 assert.equal(reads,0);assert.equal(providerCalls,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM payment_ledger').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_expiry_recoveries').get().n,0);
});

test('every administrative sandbox path rejects malformed allowlists and removed administrators consistently',async t=>{
 const {sql,now,readiness,reconciliation,adminCall,call}=await fixture(t);
 purchase(sql,now);
 const {body:recovery}=recoverFixture(sql,now,'tip');
 const pending=await (await adminCall({kind:'refund',account:'a',body:{action:'request',workspace:'w1',purchaseId:'purchase1',category:'satisfaction'}})).json();
 const created=await (await adminCall({body:{action:'create',accountId:'a',evidenceRef:'fixture1',category:'account_abuse'}})).json();
 assert.ok(pending.reviewId&&created.reviewId);
 let providerCalls=0;t.mock.method(globalThis,'fetch',async()=>{providerCalls++;throw Error('Unexpected provider call');});
 const adminPaths=override=>[
  ()=>readiness({query:'?stripePrices=1',override}),
  ()=>reconciliation({override}),
  ()=>reconciliation({query:'?kind=tip&attempt=recover1',override}),
  ()=>reconciliation({body:recovery,override}),
  ()=>adminCall({kind:'refund',query:'?admin=true',override}),
  ()=>adminCall({kind:'refund',body:{action:'approve',reviewId:pending.reviewId},override}),
  ()=>adminCall({override}),
  ()=>adminCall({body:{action:'decide',reviewId:created.reviewId,outcome:'confirmed',reviewedEvidence:true},override})
 ];
 for(const PAYMENT_SANDBOX_ADMIN_ACCOUNTS of [undefined,'not json','null','"b"','[]','["a"]','["b",42]','["b","bad id"]',JSON.stringify(['b','x'.repeat(129)])]){
  const override={...recoveryFlags,PAYMENT_SANDBOX_ADMIN_ACCOUNTS};
  for(const doRequest of adminPaths(override)){
   const r=await doRequest();assert.equal(r.status,403);assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
 }
 // Removing administrator access does not invalidate ordinary customer access.
 assert.equal((await call({account:'b'})).status,200);
 // Disabling admin mutations leaves authorized read-only diagnostics available.
 const readOnly={...recoveryFlags,PAYMENT_SANDBOX_ADMIN_ENABLED:'false'};
 assert.equal((await readiness({override:readOnly})).status,200);
 assert.equal((await reconciliation({override:readOnly})).status,200);
 assert.equal((await reconciliation({body:recovery,override:readOnly})).status,403);
 assert.equal((await adminCall({kind:'refund',query:'?admin=true',override:readOnly})).status,403);
 assert.equal((await adminCall({override:readOnly})).status,403);
 // A revoked session must not pass even a valid administrator allowlist.
 sql.prepare('UPDATE account_sessions SET revoked_at=? WHERE token_hash=?').run(now,await sessionHash('b'.repeat(64)));
 for(const doRequest of adminPaths(recoveryFlags))assert.equal((await doRequest()).status,401);
 assert.equal((await call({account:'a'})).status,200);
 assert.equal(providerCalls,0);
 assert.equal(sql.prepare("SELECT state FROM tip_attempts WHERE id='recover1'").get().state,'open');
 assert.equal(sql.prepare('SELECT count(*) AS n FROM checkout_expiry_recoveries').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM satisfaction_refund_approvals').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM account_restrictions').get().n,0);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM fraud_review_decisions').get().n,0);
});

test('reconciliation-only mode records a previously paid test checkout while preventing every customer billing action',async t=>{
 const {sql,now,eventRequest,call,adminCall,readiness}=await fixture(t);
 const paused={PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true'};
 const attempt='paused1',paidAt=now-10,end=paidAt+2592000,sessionId='cs_test_paused',customer='cus_paused',sub='sub_paused',invoice='in_paused',payment='pi_paused',charge='ch_paused',item='si_paused';
 const meta={checkout_id:attempt,workspace_id:'w1',purpose:'subscription'},list=x=>({has_more:false,data:[x]});
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,'w1','a','professional','price_test',1500,'open',?,?,?)").run(attempt,sessionId,now-120,now-120);
 const objects={
  ['/v1/checkout/sessions/'+sessionId]:{id:sessionId,object:'checkout.session',livemode:false,mode:'subscription',status:'complete',payment_status:'paid',currency:'usd',customer,subscription:sub,invoice,client_reference_id:attempt,metadata:meta,amount_total:1500,amount_subtotal:1500},
  ['/v1/subscriptions/'+sub]:{id:sub,object:'subscription',livemode:false,status:'active',customer,latest_invoice:invoice,metadata:meta,items:list({id:item,quantity:1,current_period_start:paidAt,current_period_end:end,price:{id:'price_test',livemode:false,currency:'usd',unit_amount:1500,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}})},
  ['/v1/invoices/'+invoice]:{id:invoice,object:'invoice',livemode:false,customer,parent:{type:'subscription_details',subscription_details:{subscription:sub}},billing_reason:'subscription_create',status:'paid',currency:'usd',amount_paid:1500,total:1500,amount_remaining:0,post_payment_credit_notes_amount:0,lines:list({amount:1500,quantity:1,parent:{subscription_item_details:{subscription_item:item,proration:false}},pricing:{price_details:{price:'price_test'}},period:{start:paidAt,end}})},
  '/v1/invoice_payments':list({object:'invoice_payment',livemode:false,invoice,status:'paid',currency:'usd',amount_paid:1500,payment:{type:'payment_intent',payment_intent:payment},status_transitions:{paid_at:paidAt}}),
  ['/v1/payment_intents/'+payment]:{id:payment,object:'payment_intent',livemode:false,status:'succeeded',customer,currency:'usd',amount_received:1500,latest_charge:charge},
  ['/v1/charges/'+charge]:{id:charge,object:'charge',livemode:false,payment_intent:payment,customer,currency:'usd',amount:1500,amount_captured:1500,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}}
 };
 let reads=0;t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(options.method??'GET','GET');assert.equal(options.redirect,'manual');assert.equal(options.headers.Authorization,'Bearer '+secret);assert.ok(objects[u.pathname],u.pathname);return Response.json(objects[u.pathname]);
 });
 const event={id:'evt_paused',object:'event',created:now,livemode:false,type:'checkout.session.completed',data:{object:{id:sessionId,mode:'subscription',metadata:meta}}};
 function count(table){return sql.prepare('SELECT count(*) AS n FROM '+table).get().n;}
 const unchanged=()=>{assert.equal(count('payment_ledger'),0);assert.equal(count('initial_subscription_activations'),0);assert.equal(count('checkout_attempts'),1);assert.equal(count('tip_attempts'),0);assert.equal(sql.prepare("SELECT state FROM checkout_attempts WHERE id=?").get(attempt).state,'open');};
 assert.equal((await call({override:paused})).status,503);
 for(const body of [{workspace:'w1',action:'subscription',plan:'professional'},{workspace:'w1',action:'tip',amountMinor:500,consent:true},{workspace:'w1',action:'portal'}]){
  assert.equal((await call({body,override:paused})).status,503);
 }
 assert.equal((await adminCall({kind:'refund',query:'?admin=true',override:paused})).status,503);
 assert.equal((await adminCall({override:paused})).status,503);
 for(const flag of [undefined,'false','TRUE',true]){
  assert.equal((await eventRequest(event,undefined,{...paused,PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:flag})).status,503);
 }
 for(const override of [{CUSTOMER_AUTH_ENABLED:'false'},{STRIPE_TEST_SECRET:'sk_live_fixture'},{STRIPE_TEST_WEBHOOK_SECRET:undefined},{PAYMENT_SANDBOX_ORIGIN:'https://businesscheck.pages.dev'}]){
  assert.equal((await eventRequest(event,undefined,{...paused,...override})).status,503);
 }
 const production='https://businesscheck.pages.dev';
 sql.prepare('UPDATE payment_sandbox_environment SET origin=? WHERE id=1').run(production);
 assert.equal((await eventRequest(event,undefined,{...paused,PAYMENT_SANDBOX_ORIGIN:production},production)).status,503);
 assert.equal((await eventRequest(event,undefined,paused)).status,503);
 sql.prepare('UPDATE payment_sandbox_environment SET origin=? WHERE id=1').run(origin);
 assert.equal((await eventRequest(event,'invalid',paused)).status,400);
 assert.equal((await eventRequest({...event,livemode:true},undefined,paused)).status,400);
 assert.equal(reads,0);unchanged();
 const diag=await (await readiness({override:paused})).json();
 assert.equal(diag.checks.paymentSandboxEnabled,false);assert.equal(diag.pilot.optionalServiceFlags.paymentWebhookReconciliation,true);assert.equal(diag.pilot.optionalServiceFlags.paymentWebhookReceipt,true);assert.equal(diag.productionReady,false);assert.equal(diag.providerConnectivityVerified,false);
 const off=await (await readiness({override:{...paused,PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'false'}})).json();
 assert.equal(off.pilot.optionalServiceFlags.paymentWebhookReceipt,false);
 assert.equal(reads,0);
 objects['/v1/checkout/sessions/'+sessionId].metadata={...meta,workspace_id:'w2'};
 assert.equal((await eventRequest(event,undefined,paused)).status,503);unchanged();
 objects['/v1/checkout/sessions/'+sessionId].metadata=meta;
 const before=reads;const r=await eventRequest(event,undefined,paused);assert.equal(r.status,200);assert.deepEqual(await r.json(),{received:true});assert.equal(reads,before+6);
 assert.equal(count('payment_ledger'),1);assert.equal(count('initial_subscription_activations'),1);
 assert.deepEqual({...sql.prepare("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id='w1'").get()},{plan_key:'professional',status:'active',period_end:end});
 const after=reads;assert.deepEqual(await (await eventRequest(event,undefined,paused)).json(),{received:true,replayed:true});assert.equal(reads,after);
 assert.equal((await eventRequest({...event,id:'evt_paused_duplicate'},undefined,paused)).status,200);assert.equal(count('payment_ledger'),1);
 assert.equal((await call({override:paused})).status,503);
});


test('second signed satisfaction refund applies one account-wide ban across workspaces and preserves other owners',async t=>{
 const {sql,now,eventRequest,adminCall,call}=await fixture(t);
 // All records here are fictional, in-memory history. Never import this data
 // into staging or production, or move a real account's cooldown backward.
 const old=now-95*86400;
 sql.exec("INSERT INTO workspaces(id,name) VALUES('w_history','Historical test workspace'); INSERT INTO memberships VALUES('w_history','a','owner');");
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('purchase_old','w_history','a','professional','price_test',1500,'open','cs_test_old',?,?)").run(old-120,old-120);
 sql.prepare("INSERT INTO initial_subscription_activations VALUES('purchase_old','evt_old_purchase','pi_old','cus_old','sub_old',?,?,?)").run(old-110,old-110+2592000,old-100);
 sql.exec("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('review_old','w_history','pi_old','satisfaction')");
 sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review_old','b',?,?)").run(old-90,old-80);
 sql.prepare("INSERT INTO satisfaction_refund_completions VALUES('review_old','evt_old_refund','re_old','pi_old','a',1500,?,?)").run(old-70,old-60);
 const first=sql.prepare("SELECT kind,ends_at FROM account_restrictions WHERE review_id='review_old'").get();
 assert.equal(first.kind,'paid_cooldown');assert.ok(first.ends_at<now);
 assert.equal((await call({account:'a'})).status,200);

 // Simulate a different owner with an independent active subscription.
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('purchase_other','w2','b','professional','price_test',1500,'open','cs_test_other',?,?)").run(now-120,now-120);
 sql.prepare("INSERT INTO initial_subscription_activations VALUES('purchase_other','evt_other_purchase','pi_other','cus_other','sub_other',?,?,?)").run(now-110,now-110+2592000,now-100);
 const other=()=>sql.prepare("SELECT * FROM billing_accounts WHERE workspace_id='w2'").get();
 const untouched=other();
 purchase(sql,now);
 const created=await adminCall({kind:'refund',account:'a',body:{action:'request',workspace:'w1',purchaseId:'purchase1',category:'satisfaction'}});
 assert.equal(created.status,201);const {reviewId}=await created.json();
 assert.equal((await adminCall({kind:'refund',body:{action:'approve',reviewId}})).status,200);
 const approved=sql.prepare('SELECT approved_at FROM satisfaction_refund_approvals WHERE review_id=?').get(reviewId).approved_at;
 const refund={id:'re_second',object:'refund',status:'succeeded',currency:'usd',payment_intent:'pi_purchase',charge:'ch_second',amount:1500,created:approved};
 const pi={id:'pi_purchase',object:'payment_intent',livemode:false,status:'succeeded',customer:'cus_purchase',currency:'usd',amount_received:1500,latest_charge:'ch_second'};
 const charge={id:'ch_second',object:'charge',livemode:false,customer:'cus_purchase',payment_intent:pi.id,currency:'usd',amount_captured:1500,refunded:true,amount_refunded:1500,disputed:false};
 const sub={id:'sub_purchase',object:'subscription',livemode:false,status:'canceled',customer:'cus_purchase',ended_at:approved,metadata:{workspace_id:'w1',checkout_id:'purchase1',purpose:'subscription'}};
 const objects={'/v1/refunds/re_second':refund,'/v1/payment_intents/pi_purchase':pi,'/v1/charges/ch_second':charge,'/v1/subscriptions/sub_purchase':sub};
 let reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(options.method??'GET','GET');
  assert.equal(options.headers.Authorization,'Bearer '+secret);assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');
  assert.ok(objects[u.pathname]);return Response.json(objects[u.pathname]);
 });
 const event={id:'evt_second_refund',object:'event',created:approved,livemode:false,type:'refund.updated',data:{object:{id:refund.id,status:'succeeded'}}};
 const count=(table,where='1=1')=>sql.prepare('SELECT count(*) AS n FROM '+table+' WHERE '+where).get().n;
 const secondPayment=()=>sql.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_purchase'").get().refunded_minor;
 const session=id=>sql.prepare('SELECT revoked_at FROM account_sessions WHERE account_id=?').get(id).revoked_at;
 function before(){assert.equal(count('satisfaction_refund_completions'),1);assert.equal(count('account_restrictions',"kind='permanent'"),0);assert.equal(secondPayment(),0);assert.equal(session('a'),null);assert.equal(session('b'),null);assert.deepEqual(other(),untouched);}
 before();
 assert.equal((await eventRequest(event,'invalid')).status,400);assert.equal(reads,0);before();
 refund.amount=1499;assert.equal((await eventRequest(event)).status,503);refund.amount=1500;before();
 sub.metadata.workspace_id='w2';assert.equal((await eventRequest(event)).status,503);sub.metadata.workspace_id='w1';before();
 assert.equal((await eventRequest(event)).status,200);
 assert.equal(count('satisfaction_refund_completions',"account_id='a'"),2);
 assert.equal(count('account_restrictions',"account_id='a' AND kind='permanent' AND ends_at IS NULL"),1);
 assert.equal(count('account_restrictions',"account_id='b'"),0);
 assert.equal(sql.prepare("SELECT plan_key FROM billing_accounts WHERE workspace_id='w1'").get().plan_key,'free');
 assert.equal(secondPayment(),1500);assert.ok(session('a')!==null);assert.equal(session('b'),null);
 assert.equal((await call({account:'a'})).status,401);assert.equal((await call({account:'b'})).status,200);
 assert.deepEqual(other(),untouched);
 const replayReads=reads;assert.deepEqual(await (await eventRequest(event)).json(),{received:true,replayed:true});assert.equal(reads,replayReads);
 assert.equal((await eventRequest({...event,id:'evt_second_refund_duplicate'})).status,200);
 assert.equal(count('satisfaction_refund_completions'),2);assert.equal(count('account_restrictions',"kind='permanent'"),1);
 assert.equal(secondPayment(),1500);assert.equal(session('b'),null);assert.deepEqual(other(),untouched);
});


test('read-only renewal clock diagnostic verifies exact test associations without changing billing or webhook time',async t=>{
 const {reconciliation,eventRequest,sql,now}=await fixture(t);
 purchase(sql,now);
 const start=sql.prepare("SELECT period_end FROM billing_accounts WHERE workspace_id='w1'").get().period_end,end=start+2592000;
 const clockId='clock_fixture',list=x=>({has_more:false,data:[x]});
 const sub={id:'sub_purchase',object:'subscription',livemode:false,status:'active',customer:'cus_purchase',latest_invoice:'in_clock',test_clock:clockId,metadata:{purpose:'subscription',checkout_id:'purchase1',workspace_id:'w1'},items:list({id:'si_clock',quantity:1,current_period_start:start,current_period_end:end,price:{id:'price_test',livemode:false,currency:'usd',unit_amount:1500,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}})};
 const customer={id:'cus_purchase',object:'customer',livemode:false,test_clock:clockId,email:'private_fixture@example.test'};
 const clock={id:clockId,object:'test_helpers.test_clock',livemode:false,status:'ready',frozen_time:start+3600};
 const inv={id:'in_clock',object:'invoice',livemode:false,test_clock:clockId,customer:sub.customer,parent:{type:'subscription_details',subscription_details:{subscription:sub.id}},billing_reason:'subscription_cycle',status:'paid',currency:'usd',amount_paid:1500,total:1500,amount_remaining:0,post_payment_credit_notes_amount:0,lines:list({amount:1500,quantity:1,parent:{subscription_item_details:{subscription_item:'si_clock',proration:false}},pricing:{price_details:{price:'price_test'}},period:{start,end}})};
 const pay={object:'invoice_payment',livemode:false,invoice:inv.id,status:'paid',currency:'usd',amount_paid:1500,payment:{type:'payment_intent',payment_intent:'pi_clock'},status_transitions:{paid_at:start}};
 const pi={id:'pi_clock',object:'payment_intent',livemode:false,status:'succeeded',customer:sub.customer,currency:'usd',amount_received:1500,latest_charge:'ch_clock'};
 const charge={id:'ch_clock',object:'charge',livemode:false,payment_intent:pi.id,customer:sub.customer,currency:'usd',amount:1500,amount_captured:1500,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}};
 const objects={'/v1/subscriptions/sub_purchase':sub,'/v1/customers/cus_purchase':customer,['/v1/test_helpers/test_clocks/'+clockId]:clock};
 objects['/v1/invoices/in_clock']=inv;objects['/v1/invoice_payments']=list(pay);objects['/v1/payment_intents/pi_clock']=pi;objects['/v1/charges/ch_clock']=charge;
 let reads=0,changeState=false;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');
  assert.equal(options.method??'GET','GET');assert.equal(options.headers.Authorization,'Bearer '+secret);
  assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');assert.equal(options.redirect,'manual');
  if(u.pathname==='/v1/invoice_payments'){assert.equal(u.searchParams.get('invoice'),inv.id);assert.equal(u.searchParams.get('status'),'paid');}
  if(changeState&&u.pathname==='/v1/charges/ch_clock')sql.prepare("UPDATE billing_accounts SET updated_at='changed' WHERE workspace_id='w1'").run();
  assert.ok(objects[u.pathname],u.pathname);return Response.json(objects[u.pathname]);
 });
 const query='?kind=renewal&attempt=purchase1',override={PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true'};
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 const before={billing:sql.prepare('SELECT * FROM billing_accounts ORDER BY workspace_id').all(),renewals:count('subscription_renewals'),ledger:count('payment_ledger'),events:count('billing_events')};
 const unchanged=()=>{assert.deepEqual(sql.prepare('SELECT * FROM billing_accounts ORDER BY workspace_id').all(),before.billing);assert.equal(count('subscription_renewals'),before.renewals);assert.equal(count('payment_ledger'),before.ledger);assert.equal(count('billing_events'),before.events);};
 assert.equal((await reconciliation({query,account:null,override})).status,401);
 assert.equal((await reconciliation({query,account:'a',override})).status,403);
 assert.equal((await reconciliation({query})).status,503);
 assert.equal((await reconciliation({query,override:{...override,STRIPE_TEST_SECRET:'sk_live_invalid'}})).status,503);
 assert.equal((await reconciliation({query:'?kind=renewal&attempt=unknown',override})).status,404);
 assert.equal((await reconciliation({body:{action:'recover_expired',kind:'renewal',attemptId:'purchase1',confirm:true},override:{...override,PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true'}})).status,400);
 assert.equal(reads,0);unchanged();
 const read=async()=>{const r=await reconciliation({query,override});assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');const d=await r.json();assert.equal(d.testMode,true);const s=d.inspection;assert.equal(s.readOnly,true);assert.equal(s.signedEventVerified,false);assert.equal(s.databaseWriteVerified,false);assert.equal(s.productionReady,false);for(const v of ['private_fixture','clock_fixture','sub_purchase','cus_purchase','in_clock','pi_clock','ch_clock','price_test','sk_test_example'])assert.ok(!JSON.stringify(d).includes(v));return s;};
 sub.test_clock=null;assert.equal((await read()).assessment,'no_test_clock');assert.equal(reads,1);sub.test_clock=clockId;
 customer.test_clock='clock_other';assert.equal((await read()).assessment,'clock_mismatch');customer.test_clock=clockId;
 clock.status='advancing';assert.equal((await read()).assessment,'clock_not_ready');clock.status='ready';
 clock.livemode=true;assert.equal((await read()).assessment,'clock_mismatch');clock.livemode=false;
 inv.test_clock='clock_other';assert.equal((await read()).assessment,'invoice_mismatch');inv.test_clock=clockId;
 inv.billing_reason='subscription_create';assert.equal((await read()).assessment,'awaiting_renewal');inv.billing_reason='subscription_cycle';
 charge.refunded=true;assert.equal((await read()).assessment,'renewal_not_verified');charge.refunded=false;
 const evidence=await read();assert.equal(evidence.assessment,'test_clock_validation_only');assert.equal(evidence.subscriptionMatched,true);assert.equal(evidence.clockMatched,true);assert.equal(evidence.paymentMatched,true);assert.equal(evidence.wallClockValidationPassed,false);assert.equal(evidence.testClockValidationPassed,true);unchanged();
 // The original signed webhook still rejects future payment timestamps, and
 // separately rejects an event whose own timestamp is too far in the future.
 const event={id:'evt_clock',object:'event',created:now,livemode:false,type:'invoice.paid',data:{object:{id:inv.id}}};
 assert.equal((await eventRequest(event)).status,503);unchanged();
 const previousReads=reads;
 assert.equal((await eventRequest({...event,created:start})).status,400);assert.equal(reads,previousReads);unchanged();
 changeState=true;const race=await read();assert.equal(race.assessment,'local_state_changed');assert.equal(race.testClockValidationPassed,false);
 assert.equal(count('subscription_renewals'),before.renewals);assert.equal(count('payment_ledger'),before.ledger);assert.equal(count('billing_events'),before.events);
});

test('stale sandbox catalog is hidden from owners and cannot create a new reservation or provider call',async t=>{
 const {call,sql}=await fixture(t);
 const policy={enabled:true,currency:'USD',interval:'month',prices:{business:{amountMinor:2900,providerPriceId:'price_old_b'},business_plus:{amountMinor:5900,providerPriceId:'price_old_pro'}}};
 const override={PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)};
 t.mock.method(globalThis,'fetch',async()=>assert.fail('old prices must not create a provider call'));
 const d=await (await call({override})).json();
 assert.deepEqual(d.plans,[]);assert.equal(d.workspaces[0].checkoutAvailable,false);
 for(const plan of ['business','business_plus'])assert.equal((await call({override,body:{workspace:'w1',action:'subscription',plan}})).status,409);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM checkout_attempts').get().n,0);
});
