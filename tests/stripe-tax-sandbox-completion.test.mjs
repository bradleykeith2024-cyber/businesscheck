import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {completeTaxSandboxRefund,checkedSandboxReceiptConfig} from '../server-preparation/stripe-tax-sandbox-completion.js';
import {onRequestPost} from '../functions/api/refund-tax-completion-sandbox.js';
import {onRequestGet} from '../functions/staging-refund-reconciliation.js';
const now=1800000000,origin='https://businesscheck-staging.pages.dev',secret='sk_test_fiction',expected='acct_fixture',review='review1';
const tokens={owner:'1'.repeat(64),reviewer:'2'.repeat(64),other:'3'.repeat(64)};
const dir=new URL('../database/',import.meta.url);
const prop=path=>readFileSync(new URL('../server-preparation/'+path,import.meta.url),'utf8');
function request(actor='reviewer',target=origin,originHeader=target,body={reviewId:review}){
 return new Request(target+'/api/refund-tax-completion-sandbox',{method:'POST',headers:{Origin:originHeader,'Content-Type':'application/json',Cookie:actor?'__Host-bc_session='+tokens[actor]:''},body:JSON.stringify(body)});
}
async function fixture(t,{install=true,marker=true}={}){
 const raw=new DatabaseSync(':memory:');t.after(()=>raw.close());
 raw.exec('PRAGMA foreign_keys=ON');
 for(const p of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())raw.exec(readFileSync(new URL(p,dir),'utf8'));
 raw.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('reviewer','reviewer@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'); INSERT INTO memberships VALUES('w','owner','owner')");
 for(const [actor,token] of Object.entries(tokens))raw.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),actor,now-500,now+500);
 raw.prepare("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')").run(origin);
 raw.exec(prop('stripe-tax-ledger-proposal.sql'));
 raw.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('a','w','owner','business','price_fixture',1900,?,?)").run(now-400,now-400);
 raw.exec("INSERT INTO checkout_tax_modes VALUES('a','sandbox','stripe_automatic_exclusive'); UPDATE checkout_attempts SET state='open',provider_session_id='cs_test_fixture' WHERE id='a'");
 raw.prepare(`INSERT INTO subscription_tax_payments VALUES('pi_1','evt_pay','in_1','a','cus_1','sub_1','initial',1900,114,2014,'USD','US','KY','["standard_rated"]',NULL,?,?,?)`).run(now+2592000,now-300,now-300);
 raw.prepare("INSERT INTO customer_refund_requests VALUES('review1','w','owner','pi_1','satisfaction',?)").run(now-200);
 raw.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review1','reviewer',?,?)").run(now-200,now-190);
 raw.prepare("INSERT INTO sandbox_tax_refund_observations VALUES('pi_1','review1','in_1','re_1','evt_ref',1900,114,2014,?)").run(now-100);
 if(install)raw.exec(prop('stripe-tax-sandbox-completion-proposal.sql'));
 if(!marker)raw.exec('DELETE FROM payment_sandbox_environment');
 let ambiguous=false,readHook=null,writes=0;
 const DB={prepare(sql){let args=[];const q={bind(...v){args=v;return q;},async first(){return raw.prepare(sql).get(...args)??null;},async all(){return {success:true,results:raw.prepare(sql).all(...args)};},async run(){if(sql.startsWith('INSERT INTO sandbox_tax_refund_completion_evidence')){writes++;const rows=raw.prepare(sql).all(...args);if(ambiguous)throw Error('provider transport response after commit lost');return {success:true,results:rows};}return {success:true,meta:{changes:raw.prepare(sql).run(...args).changes}};}};return q;}};
 const receipt={reviewId:review,invoiceId:'in_1',refundId:'re_1',reportReference:'receipt_1',reportKind:'refund',environment:'sandbox',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-1900,reversedTaxMinor:-114,reversedGrossMinor:-2014,reviewedBy:'reviewer',verifiedAt:now-10};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',PAYMENT_SANDBOX_ORIGIN:origin,PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED:'true',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_MODE:'stripe_automatic_exclusive',PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["reviewer","owner"]',PAYMENT_SANDBOX_TAX_TEST_PAIRS:'[{"account":"owner","workspace":"w"}]',STRIPE_TEST_SECRET:secret,STRIPE_TEST_EXPECTED_ACCOUNT_ID:expected,PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId:expected,receipts:[receipt]})};
 const objects={
 'account':{object:'account',id:expected},
 'refunds/re_1':{object:'refund',id:'re_1',payment_intent:'pi_1',charge:'ch_1',currency:'usd',amount:2014,status:'succeeded',created:now-150},
 'invoices/in_1':{object:'invoice',id:'in_1',livemode:false,customer:'cus_1',parent:{subscription_details:{subscription:'sub_1'}},billing_reason:'subscription_create',status:'paid',currency:'usd',automatic_tax:{enabled:true},subtotal_excluding_tax:1900,total_excluding_tax:1900,total:2014,amount_paid:2014,post_payment_credit_notes_amount:0,pre_payment_credit_notes_amount:0},
 'payment_intents/pi_1':{object:'payment_intent',id:'pi_1',livemode:false,customer:'cus_1',status:'succeeded',amount_received:2014,currency:'usd',latest_charge:'ch_1'},
 'charges/ch_1':{object:'charge',id:'ch_1',livemode:false,customer:'cus_1',payment_intent:'pi_1',currency:'usd',amount:2014,amount_captured:2014,paid:true,captured:true,disputed:false,refunded:true,amount_refunded:2014,payment_method_details:{type:'card'}},
 'subscriptions/sub_1':{object:'subscription',id:'sub_1',livemode:false,customer:'cus_1',status:'canceled',ended_at:now-160}
 };
 const calls=[];
 const fetcher=async(url,options)=>{assert.equal(options.method,'GET');assert.equal(options.redirect,'manual');assert.equal(options.headers.Authorization,'Bearer '+secret);const p=url.replace('https://api.stripe.com/v1/','');assert.ok(Object.hasOwn(objects,p));calls.push(p);if(readHook)await readHook(p);return Response.json(objects[p]);};
 const invoke=(opts={})=>completeTaxSandboxRefund({request:request(),env,reviewId:review,clock:()=>now,fetcher,...opts});
 const held=()=>{assert.equal(raw.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_1'").get().refunded_minor,0);assert.equal(raw.prepare('SELECT status FROM refund_reviews').get().status,'approved');assert.equal(raw.prepare('SELECT status FROM billing_accounts').get().status,'active');assert.equal(raw.prepare('SELECT count(*) n FROM satisfaction_refund_completions').get().n,0);};
 const completed=()=>{assert.equal(raw.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_1'").get().refunded_minor,2014);assert.equal(raw.prepare('SELECT status FROM refund_reviews').get().status,'completed');assert.equal(raw.prepare('SELECT status FROM billing_accounts').get().status,'free');assert.equal(raw.prepare('SELECT count(*) n FROM satisfaction_refund_completions').get().n,1);assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(),[]);};
 return {raw,env,receipt,objects,calls,invoke,held,completed,setAmbiguous(){ambiguous=true;},setReadHook(fn){readHook=fn;},get writes(){return writes;}};
}
test('authenticated exact controlled review completes with fresh provider GETs, and replay makes no more provider calls or writes',async t=>{
 const f=await fixture(t);assert.deepEqual(await f.invoke(),{status:200,completed:true,alreadyCompleted:false});f.completed();
 assert.equal(f.calls.length,6);assert.equal(f.writes,1);
 assert.deepEqual(await f.invoke(),{status:200,completed:true,alreadyCompleted:true});assert.equal(f.calls.length,6);assert.equal(f.writes,1);
});
test('invalid environment, origin, authentication, admin, reviewer, pair, missing schema or marker fail before provider access',async t=>{
 const f=await fixture(t);
 for(const env of [{PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED:'false'},{PAYMENT_SANDBOX_ENABLED:'true'},{PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true'},{PAYMENT_SANDBOX_ADMIN_ENABLED:'false'},{STRIPE_TEST_SECRET:'sk_live_bad'},{PAYMENT_SANDBOX_TAX_TEST_PAIRS:'[{"account":"owner","workspace":"different"}]'}]){
  assert.equal((await f.invoke({env:{...f.env,...env}})).completed,false);f.held();
 }
 for(const rq of [request(null),request('owner'),request('other'),request('reviewer','https://businesscheckai.com'),request('reviewer',origin,'https://evil.example')]){
  assert.equal((await f.invoke({request:rq})).completed,false);f.held();
 }
 const missing=await fixture(t,{install:false});assert.equal((await missing.invoke()).completed,false);missing.held();
 const noMarker=await fixture(t,{marker:false});assert.equal((await noMarker.invoke()).completed,false);noMarker.held();
 assert.equal(f.calls.length,0);assert.equal(missing.calls.length,0);assert.equal(noMarker.calls.length,0);
});
test('server receipt is bounded, exact negative evidence, no caller-supplied facts and no stale report',async t=>{
 const f=await fixture(t);
 for(const patch of [{invoiceId:'in_wrong'},{refundId:'re_wrong'},{region:'IN'},{reversedTaxMinor:-115,reversedGrossMinor:-2015},{reportReference:'contains address'},{verifiedAt:now-200},{verifiedAt:now+1},{reviewedBy:'owner'},{extra:'private'}]){
  const env={...f.env,PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId:expected,receipts:[{...f.receipt,...patch}]})};
  assert.equal((await f.invoke({env})).completed,false);f.held();
 }
 assert.equal(checkedSandboxReceiptConfig(JSON.stringify({expectedAccountId:expected,receipts:[f.receipt,f.receipt]}),expected),null);
 assert.equal(f.calls.length,0);assert.equal(f.writes,0);
 const response=await onRequestPost({request:request('reviewer',origin,origin,{reviewId:review,receipt:f.receipt}),env:f.env});assert.equal(response.status,400);
});
test('wrong provider account, incomplete refund, live provider object, reused mismatched payment and cancellation all fail without writes',async t=>{
 const f=await fixture(t);
 for(const [key,patch] of [['account',{id:'acct_wrong'}],['refunds/re_1',{amount:1900}],['refunds/re_1',{livemode:true}],['invoices/in_1',{total:1900}],['charges/ch_1',{disputed:true}],['subscriptions/sub_1',{status:'active'}],['refunds/re_1',{created:now-50}]]){
  const orig=f.objects[key];f.objects[key]={...orig,...patch};assert.equal((await f.invoke()).completed,false);f.held();f.objects[key]=orig;
 }
 assert.equal(f.writes,0);
});
test('session revoked during provider reads aborts atomic write; never records policy or ledger',async t=>{
 const f=await fixture(t);f.setReadHook(async p=>{if(p==='refunds/re_1')f.raw.prepare("UPDATE account_sessions SET revoked_at=? WHERE account_id='reviewer'").run(now);});
 assert.equal((await f.invoke()).completed,false);f.held();assert.equal(f.writes,1);
});
test('ambiguous write result recovers from exact immutable completion rather than reissuing write',async t=>{
 const f=await fixture(t);f.setAmbiguous();assert.deepEqual(await f.invoke(),{status:200,completed:true,alreadyCompleted:true});f.completed();
 assert.equal(f.writes,1);
});

// Staging-only operator panel has no provider traffic or side effects on GET.
test('operator panel is default-closed, canonical-only, reviewer-bound and receipt-redacted',async t=>{
 const f=await fixture(t);
 const get=(actor='reviewer',host=origin,env=f.env)=>onRequestGet({request:new Request(host+'/staging-refund-reconciliation',{headers:{Cookie:actor?'__Host-bc_session='+tokens[actor]:''}}),env,clock:()=>now});
 for(const [actor,host,env,code] of [[null,origin,f.env,401],['other',origin,f.env,403],['owner',origin,f.env,503],['reviewer','https://businesscheckai.com',f.env,503],['reviewer','https://preview.businesscheck-staging.pages.dev',f.env,503],['reviewer',origin,{...f.env,PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED:'false'},503],['reviewer',origin,{...f.env,PAYMENT_SANDBOX_ENABLED:'true'},503],['reviewer',origin,{...f.env,PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true'},503],['reviewer',origin,{...f.env,PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS:undefined},503]]){
  const denied=await get(actor,host,env);assert.equal(denied.status,code);assert.equal(await denied.text(),'Staging refund reconciliation unavailable.');assert.equal(denied.headers.get('Cache-Control'),'no-store');
 }
 const stale={...f.env,PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId:expected,receipts:[{...f.receipt,verifiedAt:now-86401}]})};assert.equal((await get('reviewer',origin,stale)).status,503);
 const r=await get();assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);const html=await r.text();
 assert.ok(html.includes("Business — $20.14"));assert.ok(html.includes('value="review1"'));assert.ok(html.includes("JSON.stringify({reviewId})"));assert.match(html,/Outcome uncertain/);assert.match(html,/no refund was sent/i);assert.doesNotMatch(html,/receipt_1|acct_fixture|sk_test_fiction|re_1|in_1/);
 assert.equal(f.calls.length,0);assert.equal(f.writes,0);f.held();
});
