import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as refundGet,onRequestPost as refundPost} from '../functions/api/refund-live.js';
import {onRequestGet as membershipGet} from '../functions/api/membership.js';
import {onRequestPost as portalPost} from '../functions/api/billing-portal-live.js';
import {verifiedLivePortalUrl} from '../server-preparation/stripe-live-portal.js';
const origin='https://businesscheckai.com';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const now=Math.floor(Date.now()/1000),tokens={a:'a'.repeat(64),b:'b'.repeat(64)};
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Test A'),('w2','Test B'); INSERT INTO memberships VALUES('w1','a','owner'),('w1','b','member'),('w2','b','owner');");
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),id,now-60,now+3600);
 function dbResult(query,args){const before=sql.prepare('SELECT total_changes() AS n').get().n,statement=sql.prepare(query);const results=/\bRETURNING\b/i.test(query)?statement.all(...args):(statement.run(...args),[]);return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};}
 const DB={prepare(query){const bind=(...args)=>({first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>dbResult(query,args)});return {...bind(),bind};}};
 function purchase(ws,acct,session,customer,id){
  sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,?,'business','price_fixture',2900,'open',?,?,?)").run(id,ws,acct,session,now-120,now-120);
  sql.prepare("INSERT INTO initial_subscription_activations(attempt_id,event_id,payment_id,customer_id,subscription_id,paid_at,period_end,activated_at) VALUES(?,?,?,?,?,?,?,?)").run(id,'evt_'+id,'pi_'+id,customer,'sub_'+id,now-60,now+30*86400,now-55);
 }
 purchase('w1','a','cs_live_A','cus_A','purchaseA');purchase('w2','b','cs_test_B','cus_B','purchaseB');
 const env={CUSTOMER_AUTH_ENABLED:'true',DB,LIVE_REFUND_REQUESTS_ENABLED:'true',LIVE_REFUND_ADMIN_ENABLED:'true',LIVE_REFUND_ADMIN_ACCOUNTS:'["b"]',LIVE_PORTAL_ENABLED:'true',STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictionalfixtureonly',STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',STRIPE_LIVE_PORTAL_CONFIGURATION:'bpc_fixture'};
 function call({kind='refund',account='a',body,query='',host=origin,requestOrigin=origin,override={}}={}){
  const post=body!==undefined,handler=kind==='portal'?portalPost:post?refundPost:refundGet;
  return handler({request:new Request(host+'/api/'+kind+'-live'+query,{method:post?'POST':'GET',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})},...(post?{body:JSON.stringify(body)}:{})}),env:{...env,...override}});
 }
 return {sql,call,env,now};
}

test('no-questions request is owned, live, durable and does not execute a refund',async t=>{
 const {sql,call}=await fixture(t);
 const data=await(await call({query:'?workspace=w1'})).json();assert.equal(data.purchases[0].eligible,true);assert.equal(data.purchases[0].purchaseId,'purchaseA');assert.ok(!JSON.stringify(data).includes('pi_'));
 assert.deepEqual((await(await call({account:'b',query:'?workspace=w2'})).json()).purchases,[]);
 const body={action:'request',workspace:'w1',purchaseId:'purchaseA'};
 assert.equal((await call({account:'b',body})).status,404);
 assert.equal((await call({body,requestOrigin:'https://example.invalid'})).status,403);
 assert.equal((await call({body,override:{LIVE_REFUND_REQUESTS_ENABLED:'false'}})).status,503);
 const r=await call({body});assert.equal(r.status,201);const result=await r.json();assert.equal(result.refundSent,false);assert.equal(result.status,'pending');
 assert.equal(sql.prepare("SELECT category FROM customer_refund_requests").get().category,'satisfaction');
 assert.equal(sql.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_purchaseA'").get().refunded_minor,0);
 assert.equal((await call({body})).status,409);
 const approve={action:'approve',reviewId:result.reviewId};
 assert.equal((await call({body:approve})).status,403);
 const ap=await call({account:'b',body:approve});assert.equal(ap.status,200);assert.equal((await ap.json()).refundSent,false);
 assert.equal(sql.prepare("SELECT status FROM refund_reviews WHERE id=?").get(result.reviewId).status,'approved');
});
test('portal never writes for nonowners, sandbox purchases or unsafe config',async t=>{
 const {call}=await fixture(t);let posts=0,unsafe=true,addressEdits=false,allowedUpdates=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(opts.method==='POST'){posts++;return Response.json({object:'billing_portal.session',id:'bps_fixture',livemode:true,customer:'cus_A',configuration:'bpc_fixture',return_url:origin+'/account.html',url:'https://billing.stripe.com/p/session/fictional'});}
  if(url.endsWith('/account'))return Response.json({object:'account',id:'acct_fixture'});
  if(url.endsWith('/customers/cus_A'))return Response.json({object:'customer',id:'cus_A',livemode:true});
  assert.ok(url.endsWith('/billing_portal/configurations/bpc_fixture'));
  return Response.json({object:'billing_portal.configuration',id:'bpc_fixture',active:true,livemode:true,login_page:{enabled:false},features:{customer_update:{enabled:addressEdits,allowed_updates:allowedUpdates},subscription_update:{enabled:unsafe},subscription_cancel:{enabled:true,mode:'at_period_end',proration_behavior:'none',cancellation_reason:{enabled:false}},invoice_history:{enabled:true},payment_method_update:{enabled:true}}});
 });
 assert.equal((await call({kind:'portal',account:'b',body:{workspace:'w1'}})).status,404);
 assert.equal((await call({kind:'portal',account:'b',body:{workspace:'w2'}})).status,404);
 assert.equal((await call({kind:'portal',body:{workspace:'w1'}})).status,503);assert.equal(posts,0);
 unsafe=false;addressEdits=true;allowedUpdates=['address'];
 assert.equal((await call({kind:'portal',body:{workspace:'w1'}})).status,503);assert.equal(posts,0);
 addressEdits=false;assert.equal((await call({kind:'portal',body:{workspace:'w1'}})).status,503);assert.equal(posts,0);
 allowedUpdates=[];const r=await call({kind:'portal',body:{workspace:'w1'}});assert.equal(r.status,200);assert.equal((await r.json()).url,'https://billing.stripe.com/p/session/fictional');assert.equal(posts,1);
});
test('portal only accepts exact provider URL shapes',()=>{
 for(const url of ['https://billing.stripe.com.evil.example/p/session/abc','https://user@billing.stripe.com/p/session/abc','https://billing.stripe.com/p/session/abc#other','https://billing.stripe.com/p/session?secret=abc&extra=1'])assert.throws(()=>verifiedLivePortalUrl(url));
 assert.equal(verifiedLivePortalUrl('https://billing.stripe.com/p/session?secret=abc'),'https://billing.stripe.com/p/session?secret=abc');
});

test('membership refund controls survive a portal ownership query failure without provider calls',async t=>{
 const {env}=await fixture(t);
 const original=env.DB;
 let ownershipFailures=0,providerCalls=0;
 t.mock.method(globalThis,'fetch',async()=>{providerCalls++;throw Error('No network expected');});
 const DB={prepare(query){
  if(query.includes('SELECT b.provider_customer_id FROM billing_accounts')){
   ownershipFailures++;throw Error('Fictional portal lookup failure');
  }
  return original.prepare(query);
 },batch:async queries=>Promise.all(queries.map(q=>q.all()))};
 const request=new Request(origin+'/api/membership?workspace=w1',{headers:{Cookie:'__Host-bc_session='+'a'.repeat(64)}});
 const r=await membershipGet({request,env:{...env,DB}});
 assert.equal(r.status,200);
 const d=await r.json();
 assert.equal(ownershipFailures,1);
 assert.equal(d.portalAvailable,false);
 assert.equal(d.refundAvailable,true);
 assert.equal(providerCalls,0);
 const disabled=await membershipGet({request,env:{...env,DB,LIVE_REFUND_REQUESTS_ENABLED:'false'}});
 assert.equal((await disabled.json()).refundAvailable,false);
});
