
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestPost} from '../functions/api/refund-execute-live.js';
import {onRequestGet as adminGet} from '../functions/api/refund-admin-live.js';
import {reconcileLiveRiskEvent} from '../server-preparation/stripe-live-risk.js';
import {createHmac} from 'node:crypto';
const origin='https://businesscheckai.com';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const now=Math.floor(Date.now()/1000),tokens={a:'a'.repeat(64),b:'b'.repeat(64),c:'c'.repeat(64)};
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'),('c','c@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Fictional A'); INSERT INTO memberships VALUES('w1','a','owner');");
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),account,now-100,now+3600);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('attempt','w1','a','business','price_fixture',2900,'open','cs_live_fixture',?,?)").run(now-1000,now-1000);
 sql.prepare("INSERT INTO initial_subscription_activations VALUES('attempt','evt_paid','pi_fixture','cus_fixture','sub_fixture',?,?,?)").run(now-900,now+2591000,now-900);
 sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w1','a','pi_fixture','satisfaction',?)").run(now-500);
 sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','b',?,?)").run(now-500,now-400);
 function run(query,args){
  const stmt=sql.prepare(query),results=/\bRETURNING\b/i.test(query)?stmt.all(...args):(stmt.run(...args),[]);
  return {success:true,results,meta:{changes:sql.prepare('SELECT changes() AS n').get().n}};
 }
 const DB={prepare(query){const bind=(...args)=>({first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>run(query,args)});return {...bind(),bind};}};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',LIVE_REFUND_EXECUTION_ENABLED:'true',LIVE_REFUND_EXECUTION_READY:'true',LIVE_REFUND_REQUESTS_ENABLED:'true',LIVE_REFUND_ADMIN_ENABLED:'true',LIVE_REFUND_ADMIN_ACCOUNTS:'["a","b"]',LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_fictional_fixture'};
 const call=({account='b',host=origin,requestOrigin=origin,body={reviewId:'review',confirmation:'SEND FULL REFUND'},override={}}={})=>onRequestPost({env:{...env,...override},request:new Request(host+'/api/refund-execute-live',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})},body:JSON.stringify(body)})});
 return {sql,DB,env,call,now};
}
function stripe(t,f,{patch={},failPost=false,beforePost}={}){
 const calls=[],objects={
  account:{object:'account',id:'acct_fixture'},
  'payment_intents/pi_fixture':{object:'payment_intent',id:'pi_fixture',livemode:true,status:'succeeded',customer:'cus_fixture',currency:'usd',amount_received:2900,latest_charge:'ch_fixture'},
  'charges/ch_fixture':{object:'charge',id:'ch_fixture',livemode:true,customer:'cus_fixture',payment_intent:'pi_fixture',currency:'usd',paid:true,captured:true,amount:2900,amount_captured:2900,amount_refunded:0,refunded:false,disputed:false,payment_method_details:{type:'card'}},
  'subscriptions/sub_fixture':{object:'subscription',id:'sub_fixture',livemode:true,customer:'cus_fixture',status:'canceled',ended_at:f.now-300,metadata:{checkout_id:'attempt',purpose:'subscription'}},
  'refunds/re_fixture':{object:'refund',id:'re_fixture',charge:'ch_fixture',payment_intent:'pi_fixture',currency:'usd',amount:2900,status:'succeeded',created:f.now}
 };
 for(const [path,values] of Object.entries(patch))Object.assign(objects[path],values);
 const fetcher=async(url,opts)=>{
  calls.push(opts.method);assert.equal(new URL(url).origin,'https://api.stripe.com');assert.equal(opts.redirect,'manual');
  if(opts.method==='GET'){const obj=objects[new URL(url).pathname.slice(4)];assert.ok(obj,url);return Response.json(obj);}
  assert.equal(url,'https://api.stripe.com/v1/refunds');assert.equal(opts.method,'POST');assert.equal(opts.headers['Idempotency-Key'],'businesscheck/refund/review');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(opts.body)),{charge:'ch_fixture',amount:'2900',reason:'requested_by_customer'});
  assert.equal(f.sql.prepare("SELECT state FROM live_refund_execution_attempts WHERE review_id='review'").get().state,'reserved');
  beforePost?.();if(failPost)throw Error('fictional lost response');
  return Response.json(objects['refunds/re_fixture']);
 };
 t.mock.method(globalThis,'fetch',fetcher);return {calls,objects,fetcher};
}
const attempts=f=>f.sql.prepare('SELECT * FROM live_refund_execution_attempts').all();
test('disabled, foreign, unauthorized and self-refund requests never reach provider',async t=>{
 const f=await fixture(t),s=stripe(t,f);
 for(const key of ['LIVE_REFUND_EXECUTION_ENABLED','LIVE_REFUND_EXECUTION_READY','LIVE_REFUND_REQUESTS_ENABLED','LIVE_WEBHOOK_RECONCILIATION_ENABLED'])assert.equal((await f.call({override:{[key]:'false'}})).status,503,key);
 assert.equal((await f.call({account:null})).status,401);
 assert.equal((await f.call({account:'c'})).status,403);
 assert.equal((await f.call({account:'a'})).status,409);
 assert.equal((await f.call({host:'https://example.test'})).status,503);
 assert.equal((await f.call({requestOrigin:'https://example.test'})).status,403);
 assert.equal((await f.call({body:{reviewId:'review',confirmation:'SEND FULL REFUND',amount:1}})).status,400);
 assert.equal((await f.call({body:{reviewId:'review',confirmation:'yes'}})).status,400);
 assert.equal(s.calls.length,0);assert.equal(attempts(f).length,0);
});
test('verified cancellation and unrefunded original card charge are mandatory',async t=>{
 const f=await fixture(t),s=stripe(t,f,{patch:{'subscriptions/sub_fixture':{status:'active'}}});
 assert.equal((await f.call()).status,409);assert.equal(s.calls.includes('POST'),false);assert.equal(attempts(f).length,0);
 s.objects['subscriptions/sub_fixture'].status='canceled';s.objects['charges/ch_fixture'].amount_refunded=100;
 assert.equal((await f.call()).status,409);assert.equal(s.calls.includes('POST'),false);assert.equal(attempts(f).length,0);
 s.objects['charges/ch_fixture'].amount_refunded=0;s.objects['charges/ch_fixture'].disputed=true;
 assert.equal((await f.call()).status,409);assert.equal(s.calls.includes('POST'),false);assert.equal(attempts(f).length,0);
});
test('full submission reserves durably once; signed live webhook alone completes refund and cooldown',async t=>{
 const f=await fixture(t),s=stripe(t,f);
 const response=await f.call();assert.equal(response.status,200);assert.deepEqual(await response.json(),{submitted:true,refundConfirmed:false});
 assert.equal(attempts(f)[0].state,'submitted');assert.equal(attempts(f)[0].provider_refund_id,'re_fixture');
 assert.equal(f.sql.prepare("SELECT status FROM refund_reviews").get().status,'approved');
 assert.equal(f.sql.prepare("SELECT refunded_minor FROM payment_ledger").get().refunded_minor,0);
 assert.equal((await f.call()).status,409);assert.equal(s.calls.filter(x=>x==='POST').length,1);
 Object.assign(s.objects['charges/ch_fixture'],{amount_refunded:2900,refunded:true});
 const event={object:'event',id:'evt_refund',type:'refund.created',created:f.now,livemode:true,data:{object:{id:'re_fixture'}}};
 const rawBody=new TextEncoder().encode(JSON.stringify(event));
 const signature='t='+f.now+',v1='+createHmac('sha256',f.env.STRIPE_LIVE_WEBHOOK_SECRET).update(f.now+'.').update(rawBody).digest('hex');
 const args={env:f.env,request:new Request(origin+'/api/stripe-webhook-live'),rawBody,signature,now:f.now,fetcher:s.fetcher};
 assert.deepEqual(await reconcileLiveRiskEvent(args),{applied:true});
 assert.equal(f.sql.prepare("SELECT status FROM refund_reviews").get().status,'completed');
 assert.equal(f.sql.prepare("SELECT refunded_minor FROM payment_ledger").get().refunded_minor,2900);
 assert.equal(f.sql.prepare("SELECT plan_key FROM billing_accounts").get().plan_key,'free');
 assert.equal(f.sql.prepare("SELECT kind FROM account_restrictions WHERE account_id='a'").get().kind,'paid_cooldown');
 assert.equal((await reconcileLiveRiskEvent(args)).reason,'already_applied');
});
test('lost response blocks duplicate refund even after idempotency cache expiry and prevents deletion',async t=>{
 const f=await fixture(t),s=stripe(t,f,{failPost:true});
 assert.equal((await f.call()).status,503);assert.equal(attempts(f)[0].state,'uncertain');
 assert.equal((await f.call()).status,409);assert.equal(s.calls.filter(x=>x==='POST').length,1);
 assert.throws(()=>f.sql.exec('DELETE FROM live_refund_execution_attempts'));
 assert.throws(()=>f.sql.exec("UPDATE live_refund_execution_attempts SET state='reserved'"));
 assert.equal(f.sql.prepare("SELECT status FROM refund_reviews").get().status,'approved');
});

test('administrator console list and detail remain local, strict allowlist and no provider identifiers in queue',async t=>{
 const f=await fixture(t),s=stripe(t,f);
 const get=({account='b',query='',host=origin,override={}}={})=>adminGet({env:{...f.env,...override},request:new Request(host+'/api/refund-admin-live'+query,{headers:account?{Cookie:'__Host-bc_session='+account.repeat(64)}:{}})});
 assert.equal((await get({account:null})).status,401);
 assert.equal((await get({account:'c'})).status,403);
 assert.equal((await get({host:'https://businesscheck-staging.pages.dev'})).status,503);
 assert.equal((await get({override:{LIVE_REFUND_REQUESTS_ENABLED:'false'}})).status,503);
 assert.equal((await get({query:'?reviewId=review&reviewId=other'})).status,400);
 assert.equal((await get({query:'?unknown=1'})).status,400);
 assert.equal((await get({query:'?reviewId=missing'})).status,404);
 const list=await (await get()).json();assert.equal(list.reviews.length,1);
 assert.deepEqual(list.reviews[0],{reviewId:'review',workspaceId:'w1',category:'satisfaction',status:'approved',amountMinor:2900,currency:'USD',requestedAt:f.now-500});
 assert.ok(!JSON.stringify(list).includes('pi_fixture'));
 const self=(await (await get({account:'a',query:'?reviewId=review'})).json()).review;
 assert.equal(self.ownRequest,true);assert.equal(self.canApprove,false);assert.equal(self.executionAvailable,false);assert.equal(self.providerReferences,null);
 const closed=(await (await get({query:'?reviewId=review',override:{LIVE_REFUND_EXECUTION_ENABLED:'false'}})).json()).review;
 assert.equal(closed.executionState,'disabled');assert.equal(closed.executionAvailable,false);assert.equal(closed.providerReferences,null);
 const open=(await (await get({query:'?reviewId=review'})).json()).review;
 assert.equal(open.executionState,'local_candidate');assert.equal(open.executionAvailable,true);assert.deepEqual(open.providerReferences,{paymentId:'pi_fixture',subscriptionId:'sub_fixture'});
 assert.equal(s.calls.length,0);
 // A missing execution ledger must not allow actions or leak provider refs.
 const broken={prepare(sql){if(sql.includes('FROM live_refund_execution_attempts'))throw Error('Missing fictional schema');return f.DB.prepare(sql);}};
 const missing=(await (await get({query:'?reviewId=review',override:{DB:broken}})).json()).review;
 assert.equal(missing.executionAvailable,false);assert.equal(missing.executionState,'unavailable');assert.equal(missing.providerReferences,null);
 assert.equal((await f.call()).status,200);
 const prior=(await (await get({query:'?reviewId=review'})).json()).review;
 assert.equal(prior.executionState,'submitted');assert.equal(prior.executionAvailable,false);
 assert.deepEqual(prior.providerReferences,{paymentId:'pi_fixture',chargeId:'ch_fixture',refundId:'re_fixture'});
 assert.equal(s.calls.filter(x=>x==='POST').length,1);
});
