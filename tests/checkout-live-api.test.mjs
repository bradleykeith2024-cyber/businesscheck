import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet} from '../functions/api/membership.js';
import {onRequestPost} from '../functions/api/checkout-live.js';
const origin='https://businesscheckai.com';
const prices={business:{amountMinor:1900,providerPriceId:'price_b_fixture'},business_plus:{amountMinor:4900,providerPriceId:'price_bp_fixture'}};
const body={workspace:'w1',plan:'business',confirmation:'START PAID SUBSCRIPTION'};
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const now=Math.floor(Date.now()/1000),tokens={a:'a'.repeat(64),b:'b'.repeat(64)};
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Fictional A'),('w2','Fictional B'); INSERT INTO memberships VALUES('w1','a','owner'),('w1','b','member'),('w2','b','owner');");
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),id,now-60,now+3600);
 function run(query,args){
  const before=sql.prepare('SELECT total_changes() AS n').get().n,statement=sql.prepare(query);
  const results=/\bRETURNING\b/i.test(query)?statement.all(...args):(statement.run(...args),[]);
  return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};
 }
 const DB={prepare(query){const bind=(...args)=>({first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>run(query,args)});return {...bind(),bind};},batch:async queries=>Promise.all(queries.map(q=>q.all()))};
 const env={DB,PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fictional',OIDC_CLIENT_SECRET:'fictional',REGISTRATION_RATE_SECRET:'fictional-only-at-least-thirty-two-characters',LIVE_BILLING_PREFLIGHT_ENABLED:'true',STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_fictional_fixture',LIVE_SUBSCRIPTION_POLICY:JSON.stringify({currency:'USD',interval:'month',prices}),LIVE_CHECKOUT_ENABLED:'true',LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_REFUND_RESERVE_VERIFIED:'true',LIVE_REFUND_EXECUTION_READY:'true',LIVE_REFUND_EXECUTION_ENABLED:'true',LIVE_REFUND_ADMIN_ENABLED:'true',LIVE_REFUND_ADMIN_ACCOUNTS:'["b"]',LIVE_REFUND_REQUESTS_ENABLED:'true',LIVE_TAX_MODE:'reviewed_no_collection',LIVE_PORTAL_ENABLED:'true',STRIPE_LIVE_PORTAL_CONFIGURATION:'bpc_fixture',CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":5,"business_plus":20}'};
 const call=({account='a',host=origin,requestOrigin=origin,input=body,raw,override={}}={})=>onRequestPost({env:{...env,...override},request:new Request(host+'/api/checkout-live',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})},body:raw??JSON.stringify(input)})});
 const membership=({account='a',workspace='w1',host=origin,override={}}={})=>onRequestGet({env:{...env,...override},request:new Request(host+'/api/membership?'+new URLSearchParams({workspace}),{headers:account?{Cookie:'__Host-bc_session='+tokens[account]}:{}})});
 return {sql,DB,call,now,env,membership};
}
function mockStripe(t,{beforePost,afterGet,brokenPrice=false,uncertain=false}={}){
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  calls.push({url,method:opts.method});assert.equal(new URL(url).origin,'https://api.stripe.com');assert.equal(opts.redirect,'manual');
  if(opts.method==='GET'){
   if(url.endsWith('/account'))return Response.json({object:'account',id:'acct_fixture',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'}});
   const p=Object.values(prices).find(x=>url.endsWith('/prices/'+x.providerPriceId));assert.ok(p);
   if(afterGet)afterGet(p);
   return Response.json({object:'price',id:p.providerPriceId,livemode:true,active:true,currency:'usd',unit_amount:brokenPrice?1:p.amountMinor,type:'recurring',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit'});
  }
  assert.equal(opts.method,'POST');assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
  const form=new URLSearchParams(opts.body),id=form.get('client_reference_id'),price=Object.values(prices).find(x=>x.providerPriceId===form.get('line_items[0][price]'));
  assert.ok(price);assert.equal(opts.headers['Idempotency-Key'],'businesscheck/checkout/'+id);assert.equal(form.get('line_items[0][quantity]'),'1');
  if(beforePost)beforePost(id);
  if(uncertain)throw Error('Fictional lost provider response');
  return Response.json({object:'checkout.session',id:'cs_live_fixture',livemode:true,status:'open',mode:'subscription',client_reference_id:id,metadata:{checkout_id:id,purpose:'subscription'},amount_subtotal:price.amountMinor,amount_total:price.amountMinor,currency:'usd',url:'https://checkout.stripe.com/c/pay/cs_live_fixture#fictional'});
 });
 return calls;
}
const attempts=sql=>sql.prepare('SELECT id,state,provider_session_id,amount_minor FROM checkout_attempts ORDER BY created_at,id').all();
const payments=sql=>sql.prepare('SELECT COUNT(*) AS n FROM payment_ledger').get().n;
test('all independent release gates, exact host, schema, sandbox marker and exact seat policy fail closed without network',async t=>{
 const {call,sql,DB}=await fixture(t);const calls=mockStripe(t);
 for(const key of ['LIVE_CHECKOUT_ENABLED','LIVE_BILLING_PREFLIGHT_ENABLED','LIVE_WEBHOOK_RECONCILIATION_ENABLED','LIVE_REFUND_RESERVE_VERIFIED','LIVE_REFUND_EXECUTION_READY','LIVE_REFUND_EXECUTION_ENABLED','LIVE_REFUND_ADMIN_ENABLED','LIVE_REFUND_ADMIN_ACCOUNTS','LIVE_REFUND_REQUESTS_ENABLED','LIVE_PORTAL_ENABLED','LIVE_TAX_MODE','CUSTOMER_TEAM_PLAN_REQUIRED','PUBLIC_CUSTOMER_ACCESS_ENABLED','WORKSPACE_PRIVACY_ENABLED','STRIPE_LIVE_WEBHOOK_SECRET'])assert.equal((await call({override:{[key]:undefined}})).status,503,key);
 for(const override of [{CUSTOMER_TEAM_SEAT_LIMITS:'{"business":6,"business_plus":20}'},{PAYMENT_SANDBOX_ENABLED:'true'},{STRIPE_LIVE_RESTRICTED_KEY:'sk_test_fixture'},{LIVE_SUBSCRIPTION_POLICY:'{}'},{DB:{prepare(query){if(query.includes('live_payment_risk_observations'))return {all:async()=>({success:false})};return DB.prepare(query);}}}])assert.equal((await call({override})).status,503);
 assert.equal((await call({host:'https://businesscheck-staging.pages.dev'})).status,503);
 sql.prepare("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')").run('https://businesscheck-staging.pages.dev');
 assert.equal((await call()).status,503);
 assert.equal(calls.length,0);assert.equal(attempts(sql).length,0);assert.equal(payments(sql),0);
});
test('explicit confirmation, authenticated owner, restrictions and seat capacity are enforced before provider reads',async t=>{
 const {call,sql,now}=await fixture(t);const calls=mockStripe(t);
 assert.equal((await call({account:null})).status,401);
 assert.equal((await call({requestOrigin:'https://foreign.example'})).status,403);
 assert.equal((await call({account:'b'})).status,409);
 assert.equal((await call({input:{...body,workspace:'w2'}})).status,409);
 for(const input of [{...body,confirmation:''},{...body,plan:'professional'},{...body,amountMinor:1},{...body,providerPriceId:'price_fake'}])assert.equal((await call({input})).status,400);
 assert.equal((await call({raw:'x'.repeat(2050)})).status,400);
 sql.prepare("INSERT INTO billing_accounts(workspace_id,provider_customer_id) VALUES('w1','cus_unverified')").run();
 assert.equal((await call()).status,409);sql.exec("DELETE FROM billing_accounts WHERE workspace_id='w1'");
 sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at,ends_at) VALUES('fixture-r','a','paid_cooldown','satisfaction_refund','reviewer',?,?)").run(now-10,now+60);
 assert.equal((await call()).status,409);sql.exec("DELETE FROM account_restrictions WHERE id='fixture-r'");
 for(let i=0;i<4;i++)sql.prepare("INSERT INTO team_invitations(id,workspace_id,email,invited_by,created_at,expires_at) VALUES(?,'w1',?,'a',?,?)").run('inv'+i,'f'+i+'@example.test',now-10,now+60);
 assert.equal((await call()).status,409);
 assert.equal(attempts(sql).length,0);assert.equal(calls.length,0);
});
test('approved owner checkout durably reserves before one provider POST, does not grant access',async t=>{
 const {call,sql}=await fixture(t);let post=0;
 const calls=mockStripe(t,{beforePost:id=>{post++;const a=attempts(sql)[0];assert.equal(a.id,id);assert.equal(a.state,'creating');assert.equal(a.amount_minor,4900);}});
 const input={...body,plan:'business_plus'};
 const r=await call({input});assert.equal(r.status,200);assert.deepEqual(await r.json(),{checkoutCreated:true,url:'https://checkout.stripe.com/c/pay/cs_live_fixture#fictional'});
 assert.equal(attempts(sql)[0].state,'open');assert.equal(attempts(sql)[0].provider_session_id,'cs_live_fixture');assert.equal(payments(sql),0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM billing_accounts').get().n,0);
 assert.equal((await call({input})).status,409);assert.equal(post,1);assert.equal(calls.length,4);
});
test('read-only configuration failure releases only the new attempt; a lost POST remains uncertain',async t=>{
 const {call,sql}=await fixture(t);
 const calls=mockStripe(t,{brokenPrice:true});
 assert.equal((await call()).status,503);assert.equal(attempts(sql)[0].state,'failed');assert.ok(calls.every(c=>c.method==='GET'));
 assert.equal(payments(sql),0);
});
test('ambiguous provider POST prevents creating another session',async t=>{
 const {call,sql}=await fixture(t);const calls=mockStripe(t,{uncertain:true});
 assert.equal((await call()).status,503);assert.equal(attempts(sql)[0].state,'uncertain');
 assert.equal((await call()).status,409);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(payments(sql),0);
});
test('session revoked during price verification blocks provider POST',async t=>{
 const {call,sql,now}=await fixture(t);let revoked=false;
 const calls=mockStripe(t,{afterGet:()=>{if(!revoked){sql.prepare("UPDATE account_sessions SET revoked_at=? WHERE account_id='a'").run(now);revoked=true;}}});
 assert.equal((await call()).status,503);assert.equal(attempts(sql)[0].state,'failed');assert.ok(calls.every(c=>c.method==='GET'));assert.equal(payments(sql),0);
});

test('unconfirmed local open write never returns the provider URL; unresolved reservation remains blocked',async t=>{
 const {call,sql,DB}=await fixture(t);const calls=mockStripe(t);
 const brokenDB={prepare(query){
  if(query.startsWith('UPDATE checkout_attempts SET state='))return {bind(...args){
   if(args[0]==='open')return {run:async()=>({success:false})};
   return DB.prepare(query).bind(...args);
  }};
  return DB.prepare(query);
 }};
 const r=await call({override:{DB:brokenDB}});assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'Checkout requires reconciliation.'});
 assert.equal(attempts(sql)[0].state,'uncertain');assert.equal((await call()).status,409);
 assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(payments(sql),0);
});
test('repeated new preflight failures are rate limited without another provider call',async t=>{
 const {call,sql}=await fixture(t);const calls=mockStripe(t,{brokenPrice:true});
 for(let i=0;i<5;i++)assert.equal((await call()).status,503);
 const count=calls.length;
 assert.equal((await call()).status,429);
 assert.equal(calls.length,count);assert.ok(calls.every(c=>c.method==='GET'));assert.equal(attempts(sql).length,5);assert.ok(attempts(sql).every(x=>x.state==='failed'));assert.equal(payments(sql),0);
});

test('membership offers only locally eligible plans without provider calls or IDs, and hides unresolved checkout',async t=>{
 const {sql,now,membership}=await fixture(t);const calls=mockStripe(t);
 const read=async args=>{const r=await membership(args);assert.equal(r.status,200);return r.json();};
 let d=await read();assert.equal(d.checkoutAvailable,true);assert.deepEqual(d.checkoutPlans,[{plan:'business',amountMinor:1900,currency:'USD',interval:'month',seats:5},{plan:'business_plus',amountMinor:4900,currency:'USD',interval:'month',seats:20}]);assert.ok(!JSON.stringify(d).includes('price_b_fixture'));
 for(const args of [{override:{LIVE_REFUND_EXECUTION_READY:'false'}},{host:'https://businesscheck-staging.pages.dev'}]){d=await read(args);assert.equal(d.checkoutAvailable,false);assert.deepEqual(d.checkoutPlans,[]);}
 assert.equal((await membership({account:'b'})).status,404);
 for(let i=0;i<4;i++)sql.prepare("INSERT INTO team_invitations(id,workspace_id,email,invited_by,created_at,expires_at) VALUES(?,'w1',?,'a',?,?)").run('inv'+i,'f'+i+'@example.test',now-10,now+60);
 d=await read();assert.deepEqual(d.checkoutPlans.map(p=>p.plan),['business_plus']);
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('pending','w1','a','business_plus','price_bp_fixture',4900,?,?)").run(now,now);
 d=await read();assert.equal(d.checkoutAvailable,false);assert.deepEqual(d.checkoutPlans,[]);assert.equal(calls.length,0);
});
