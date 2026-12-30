import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {reconcileLiveTaxCheckoutExpiry} from '../server-preparation/stripe-live-tax-checkout-expiry.js';
import {classifyLiveTaxEvent} from '../server-preparation/stripe-live-tax-routing.js';
import {onRequestPost} from '../functions/api/stripe-webhook-live.js';
const mode='stripe_automatic_exclusive',origin='https://businesscheckai.com',now=1800000000,signing='whsec_fixture',account='acct_fixture';
function fixture(t,{plan='business',tax=true,proposal=true,sandbox=false}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 const dir=new URL('../database/',import.meta.url);
 for(const f of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(f,dir),'utf8'));
 sql.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'),('other-w','Other'); INSERT INTO memberships VALUES('w','owner','owner'),('other-w','other','owner');");
 if(sandbox)sql.exec("INSERT INTO payment_sandbox_environment VALUES(1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 if(proposal)sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-ledger-proposal.sql',import.meta.url),'utf8'));
 const base=plan==='business'?1900:4900;
 sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES('a','w','owner',?,'price_fixture',?,'creating',?,?)").run(plan,base,now-100,now-100);
 if(tax&&proposal)sql.prepare("INSERT INTO checkout_tax_modes VALUES('a',?,?)").run(sandbox?'sandbox':'live',mode);
 sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_a',updated_at=? WHERE id='a'").run(now-90);
 const f={sql,writeCount:0,calls:[],ambiguous:false,skipWrite:false};
 const statement=(query,args=[])=>({
  bind(...a){return statement(query,a)},
  async first(){return sql.prepare(query).get(...args)??null},
  async all(){return {success:true,results:sql.prepare(query).all(...args)}},
  async run(){
   f.writeCount++;
   if(f.skipWrite)return {success:true,results:[]};
   const result={success:true,results:sql.prepare(query).all(...args)};
   if(f.ambiguous)throw Error('Lost write acknowledgement');
   return result;
  }
 });
 const db={prepare:statement};
 const env={DB:db,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_TAX_RECONCILIATION_ENABLED:'true',
  LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED:'true',LIVE_TAX_MODE:mode,STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictionalfixturekey',
  STRIPE_LIVE_ACCOUNT_ID:account,STRIPE_LIVE_WEBHOOK_SECRET:signing};
 const session={object:'checkout.session',id:'cs_live_a',livemode:true,mode:'subscription',status:'expired',payment_status:'unpaid',currency:'usd',
  subscription:null,payment_intent:null,invoice:null,client_reference_id:'a',metadata:{checkout_id:'a',workspace_id:'w',purpose:'subscription',tax_mode:mode},
  amount_subtotal:base,amount_total:base+base*6/100,total_details:{amount_tax:base*6/100,amount_discount:0,amount_shipping:0},
  expires_at:now-5,automatic_tax:{enabled:true,status:'complete'}};
 const objects={'/v1/account':{object:'account',id:account},'/v1/checkout/sessions/cs_live_a':session};
 f.fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.method,'GET');
  f.calls.push(u.pathname);assert.ok(objects[u.pathname]);if(f.onRead)f.onRead(u.pathname);
  return Response.json(objects[u.pathname]);
 };
 f.event=({type='checkout.session.expired',livemode=true,id='evt_expired',objectId='cs_live_a',created=now}={})=>({object:'event',id,type,livemode,created,data:{object:{id:objectId}}});
 f.request=async({event=f.event(),signature,host=origin,patch={},handler=reconcileLiveTaxCheckoutExpiry}={})=>{
  const body=JSON.stringify(event),sig=signature??'t='+now+',v1='+createHmac('sha256',signing).update(now+'.'+body).digest('hex');
  return handler({env:{...env,...patch},request:new Request(host+'/api/stripe-webhook-live',{method:'POST',body,headers:{'Stripe-Signature':sig}}),
   rawBody:new TextEncoder().encode(body),signature:sig,now,fetcher:f.fetcher});
 };
 Object.assign(f,{db,env,session,objects,base,state:()=>sql.prepare("SELECT state FROM checkout_attempts WHERE id='a'").get().state,
  count:table=>sql.prepare('SELECT COUNT(*) AS n FROM '+table).get().n});
 return f;
}
test('signed unpaid tax expiry releases only the exact reservation for both launch prices, preserving tax mode and ledger',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t,{plan});
  assert.deepEqual(await f.request(),{applied:true});assert.equal(f.state(),'expired');assert.equal(f.writeCount,1);
  assert.equal(f.count('checkout_tax_modes'),1);assert.equal(f.count('subscription_tax_payments'),0);assert.equal(f.count('payment_ledger'),0);
  assert.equal((await f.request()).reason,'already_applied');assert.equal(f.writeCount,1);
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('expiry before address collection still requires exact unpaid provider terminal object',async t=>{
 const f=fixture(t);Object.assign(f.session,{amount_total:null,total_details:null,automatic_tax:{enabled:true,status:null}});
 assert.deepEqual(await f.request(),{applied:true});
});
test('disabled flags, wrong origin, no schema, sandbox and bad signature never read provider',async t=>{
 for(const scenario of ['mode','terminal','webhook','host','schema','sandbox','unsigned','test_event','async_failure','future']){
  const f=fixture(t,{proposal:scenario!=='schema',sandbox:scenario==='sandbox'});let opts={};
  if(scenario==='mode')opts.patch={LIVE_TAX_MODE:'reviewed_no_collection'};
  if(scenario==='terminal')opts.patch={LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED:'false'};
  if(scenario==='webhook')opts.patch={LIVE_WEBHOOK_RECONCILIATION_ENABLED:'false'};
  if(scenario==='host')opts.host='https://example.test';
  if(scenario==='unsigned')opts.signature='bad';
  if(scenario==='test_event')opts.event=f.event({livemode:false});
  if(scenario==='async_failure')opts.event=f.event({type:'checkout.session.async_payment_failed'});
  if(scenario==='future')opts.event=f.event({created:now+1});
  assert.equal((await f.request(opts)).applied,false,scenario);assert.equal(f.calls.length,0,scenario);assert.equal(f.writeCount,0,scenario);assert.equal(f.state(),'open',scenario);
 }
});
test('wrong account, paid session, linked invoice/payment/subscription, mismatched mode or tenant, premature expiry, unmarked and uncertain attempts never release',async t=>{
 for(const scenario of ['account','paid','invoice','payment','sub','missing_invoice','tax_mode','workspace','live','date','event_date','subtotal','gross','shipping','unmarked','uncertain']){
  const f=fixture(t,{tax:scenario!=='unmarked'});let opts={};
  if(scenario==='account')f.objects['/v1/account'].id='acct_other';
  if(scenario==='paid')f.session.payment_status='paid';
  if(scenario==='invoice')f.session.invoice='in_other';
  if(scenario==='payment')f.session.payment_intent='pi_other';
  if(scenario==='sub')f.session.subscription='sub_other';
  if(scenario==='missing_invoice')delete f.session.invoice;
  if(scenario==='tax_mode')f.session.metadata.tax_mode='wrong';
  if(scenario==='workspace')f.session.metadata.workspace_id='other-w';
  if(scenario==='live')f.session.livemode=false;
  if(scenario==='date')f.session.expires_at=now+1;
  if(scenario==='event_date')opts.event=f.event({created:now-6});
  if(scenario==='subtotal')f.session.amount_subtotal=2900;
  if(scenario==='gross')f.session.amount_total=1;
  if(scenario==='shipping')f.session.total_details.amount_shipping=1;
  if(scenario==='uncertain')f.sql.exec("UPDATE checkout_attempts SET state='uncertain' WHERE id='a'");
  assert.equal((await f.request(opts)).applied,false,scenario);assert.equal(f.writeCount,0,scenario);
  assert.equal(f.state(),scenario==='uncertain'?'uncertain':'open',scenario);
 }
});
test('one lost acknowledgement is read back; a no-op and changed durable state stay unacknowledged',async t=>{
 const a=fixture(t);a.ambiguous=true;assert.equal((await a.request()).reason,'already_applied');assert.equal(a.state(),'expired');assert.equal(a.writeCount,1);
 const b=fixture(t);b.skipWrite=true;assert.equal((await b.request()).reason,'reconciliation_required');assert.equal(b.state(),'open');assert.equal(b.writeCount,1);
 const c=fixture(t);c.onRead=p=>{if(p.includes('checkout/sessions'))c.sql.exec("UPDATE checkout_attempts SET updated_at=1800000000 WHERE id='a'")};
 assert.equal((await c.request()).reason,'reconciliation_required');assert.equal(c.state(),'open');
});
test('classification routes expiry exclusively to tax handling, keeping async failure blocked',async t=>{
 const f=fixture(t);
 const getReader=()=>assert.fail('durable mode requires no classifier provider read');
 assert.equal(await classifyLiveTaxEvent({db:f.db,event:f.event(),getReader}),'tax_expiry');
 assert.equal(await classifyLiveTaxEvent({db:f.db,event:f.event({type:'checkout.session.async_payment_failed'}),getReader}),'tax_pending');
});
test('actual draft webhook endpoint dispatches signed expiry only with the independent terminal flag',async t=>{
 const f=fixture(t);const original=globalThis.fetch;globalThis.fetch=f.fetcher;t.after(()=>{globalThis.fetch=original});
 // Endpoint reads current clock. Use an actual current signed time, adjust
 // fixture chronology consistently; no remote provider calls.
 const current=Math.floor(Date.now()/1000);
 f.sql.prepare("UPDATE checkout_attempts SET created_at=?,updated_at=? WHERE id='a'").run(current-100,current-90);
 f.session.expires_at=current-5;
 const body=JSON.stringify(f.event({created:current})),signature='t='+current+',v1='+createHmac('sha256',signing).update(current+'.'+body).digest('hex');
 const request=()=>new Request(origin+'/api/stripe-webhook-live',{method:'POST',body,headers:{'Stripe-Signature':signature}});
 assert.equal((await onRequestPost({request:request(),env:{...f.env,LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED:'false'}})).status,503);
 assert.equal(f.state(),'open');assert.equal((await onRequestPost({request:request(),env:f.env})).status,200);
 assert.equal(f.state(),'expired');assert.equal(f.writeCount,1);
});
