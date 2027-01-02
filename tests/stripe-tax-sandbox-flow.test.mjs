import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac} from 'node:crypto';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestPost as paymentPost,onRequestGet as paymentGet} from '../functions/api/payment-sandbox.js';
import {onRequestPost as recoveryPost} from '../functions/api/reconciliation-sandbox.js';
import {onRequestPost as webhookPost} from '../functions/api/stripe-webhook-sandbox.js';
import {onRequestPost as refundPost,onRequestGet as refundGet} from '../functions/api/refund-sandbox.js';

import {createTaxSandboxCheckout,reserveTaxSandboxCheckout,taxMode} from '../server-preparation/stripe-tax-sandbox-checkout.js';
import {reconcileTaxSandboxEvent} from '../server-preparation/stripe-tax-sandbox-reconciliation.js';
import {reconcileTaxSandboxRefund} from '../server-preparation/stripe-tax-sandbox-refund.js';
const origin='https://businesscheck-staging.pages.dev',now=1800000000,month=30*86400,secret='sk_test_fixture',signing='whsec_fixture',expectedAccountId='acct_fixture';
const pairs=[{account:'owner',workspace:'w'}];
const policy={enabled:true,currency:'USD',interval:'month',prices:{business:{amountMinor:1900,providerPriceId:'price_business'},business_plus:{amountMinor:4900,providerPriceId:'price_pro'}}};
const list=x=>({object:'list',has_more:false,data:[x]});
const address={country:'US',state:'KY',postal_code:'40601',city:'Fictional',line1:'1 Example Street',line2:null};
const automaticTax={enabled:true,status:'complete',liability:{type:'self'}};
function fixture(t,{plan='business',marker=true,proposal=true,dynamicSession=false}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 const dir=new URL('../database/',import.meta.url);
 for(const f of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(f,dir),'utf8'));
 if(marker)sql.prepare("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')").run(origin);
 sql.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'),('other-w','Other'); INSERT INTO memberships VALUES('w','owner','owner'),('other-w','other','owner');");
 if(proposal)sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-ledger-proposal.sql',import.meta.url),'utf8'));
 const statement=(query,args=[])=>({
  bind(...a){return statement(query,a)},
  execute(){const stmt=sql.prepare(query),before=sql.prepare('SELECT total_changes() AS c').get().c;
   const results=/\bRETURNING\b|^\s*SELECT/i.test(query)?stmt.all(...args):(stmt.run(...args),[]);
   return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS c').get().c-before}};},
  async run(){return this.execute()},async all(){return this.execute()},async first(){return sql.prepare(query).get(...args)??null}
 });
 const db={prepare:statement,async batch(stmts){sql.exec('BEGIN');try{const results=stmts.map(s=>s.execute());sql.exec('COMMIT');return results;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 const base=policy.prices[plan].amountMinor,priceId=policy.prices[plan].providerPriceId,tax=base*6/100,gross=base+tax;
 const metadata={checkout_id:'attempt',workspace_id:'w',purpose:'subscription',tax_mode:taxMode};
 const price={object:'price',id:priceId,livemode:false,active:true,unit_amount:base,currency:'usd',type:'recurring',tax_behavior:'exclusive',billing_scheme:'per_unit',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},product:'prod_fixture'};
 const objects={
  '/v1/account':{object:'account',id:expectedAccountId},
  '/v1/tax/settings':{object:'tax.settings',livemode:false,status:'active',head_office:{address:{country:'US',state:'KY'}}},
  '/v1/tax/registrations':list({livemode:false,status:'active',country:'US',country_options:{us:{state:'KY',type:'state_sales_tax'}}}),
  ['/v1/prices/'+priceId]:price,
  '/v1/products/prod_fixture':{object:'product',livemode:false,active:true,id:'prod_fixture',tax_code:'txcd_10103001',default_price:priceId}
 };
 const calls=[],writes=[];
 let failPost=false;
 const session={object:'checkout.session',livemode:false,id:'cs_test_fixture',status:'open',mode:'subscription',payment_status:'unpaid',automatic_tax:{enabled:true,status:null},client_reference_id:'attempt',metadata,amount_subtotal:base,amount_total:base,currency:'usd',url:'https://checkout.stripe.com/c/pay/cs_test_fixture'};
 const fetcher=async(url,options)=>{
  const u=new URL(url);calls.push({path:u.pathname,method:options.method});
  assert.equal(u.origin,'https://api.stripe.com');assert.equal(options.redirect,'manual');assert.equal(options.headers.Authorization,'Bearer '+secret);
  if(options.method==='POST'){
   assert.equal(u.pathname,'/v1/checkout/sessions');writes.push(new URLSearchParams(options.body));
   const attempt=writes.at(-1).get('client_reference_id');
   assert.equal(options.headers['Idempotency-Key'],'businesscheck/checkout/'+attempt);
   if(dynamicSession){metadata.checkout_id=attempt;session.client_reference_id=attempt;}
   else assert.equal(attempt,'attempt');
   assert.equal(sql.prepare("SELECT mode FROM checkout_tax_modes WHERE attempt_id=?").get(attempt).mode,taxMode);
   if(failPost)throw Error('Ambiguous provider response');
   return Response.json(session);
  }
  assert.ok(objects[u.pathname],u.pathname);return Response.json(objects[u.pathname]);
 };
 const args={db,origin,enabled:true,pairs,account:'owner',workspace:'w',plan,policy,now,id:'attempt',secret,expectedAccountId,fetcher};
 function settle({renewal=false,region='KY',invoiceId=renewal?'in_renewal':'in_fixture',paymentId=renewal?'pi_renewal':'pi_fixture',taxAmount=tax}={}){
  const start=renewal?now+month:now,amount=base+taxAmount,loc={...address,state:region};
  const taxLine={type:'tax_rate_details',amount:taxAmount,taxable_amount:base,tax_behavior:'exclusive',taxability_reason:taxAmount?'standard_rated':'not_collecting',tax_rate_details:{tax_rate:'txr_fixture'}};
  const inv={object:'invoice',id:invoiceId,livemode:false,customer:'cus_fixture',parent:{type:'subscription_details',subscription_details:{subscription:'sub_fixture'}},billing_reason:renewal?'subscription_cycle':'subscription_create',status:'paid',automatic_tax:automaticTax,currency:'usd',subtotal:base,subtotal_excluding_tax:base,total_excluding_tax:base,total:amount,amount_due:amount,amount_paid:amount,amount_remaining:0,pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,customer_address:loc,customer_shipping:null,shipping_cost:null,amount_shipping:0,starting_balance:0,ending_balance:0,customer_tax_exempt:'none',default_tax_rates:[],total_discount_amounts:[],total_pretax_credit_amounts:[],total_taxes:[taxLine],lines:list({quantity:1,amount:base,pricing:{price_details:{price:priceId}},parent:{type:'subscription_item_details',subscription_item_details:{proration:false,subscription_item:'si_fixture'}},period:{start,end:start+month},taxes:[taxLine],discount_amounts:[],pretax_credit_amounts:[]})};
  objects['/v1/invoices/'+invoiceId]=inv;
  objects['/v1/subscriptions/sub_fixture']={object:'subscription',livemode:false,id:'sub_fixture',status:'active',customer:'cus_fixture',latest_invoice:invoiceId,metadata,automatic_tax:{enabled:true,liability:{type:'self'}},default_tax_rates:[],items:list({id:'si_fixture',quantity:1,price,current_period_start:start,current_period_end:start+month})};
  objects['/v1/invoice_payments']=list({object:'invoice_payment',livemode:false,invoice:invoiceId,status:'paid',currency:'usd',amount_paid:amount,payment:{type:'payment_intent',payment_intent:paymentId},status_transitions:{paid_at:start}});
  objects['/v1/payment_intents/'+paymentId]={object:'payment_intent',livemode:false,id:paymentId,status:'succeeded',customer:'cus_fixture',currency:'usd',amount_received:amount,latest_charge:'ch_fixture'};
  objects['/v1/charges/ch_fixture']={object:'charge',livemode:false,id:'ch_fixture',payment_intent:paymentId,customer:'cus_fixture',currency:'usd',amount,amount_captured:amount,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}};
  objects['/v1/checkout/sessions/cs_test_fixture']={...session,status:'complete',payment_status:'paid',invoice:'in_fixture',subscription:'sub_fixture',customer:'cus_fixture',automatic_tax:automaticTax,amount_total:amount,total_details:{amount_tax:taxAmount,amount_discount:0,amount_shipping:0},customer_details:{address:loc,tax_exempt:'none'},shipping_cost:null,shipping_details:null};
  return {invoiceId,paymentId,start,amount};
 }
 function event({type='checkout.session.completed',id='evt_fixture',objectId='cs_test_fixture',at=now,signature,handler=reconcileTaxSandboxEvent}={}){
  const body=JSON.stringify({object:'event',livemode:false,id,type,created:at,data:{object:{id:objectId}}});
  const sig=signature??'t='+at+',v1='+createHmac('sha256',signing).update(at+'.'+body).digest('hex');
  return handler({...args,rawBody:new TextEncoder().encode(body),signature:sig,webhookSecret:signing,now:at});
 }
 const count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 return {sql,db,objects,calls,writes,session,args,base,tax,gross,settle,event,count,ambiguous(){failPost=true;}};
}

test('tax sandbox creation reserves mode in a single batch before the exact $19 or $49 POST',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t,{plan});
  assert.deepEqual(await createTaxSandboxCheckout(f.args),{created:true,sessionId:'cs_test_fixture',url:f.session.url});
  assert.equal(f.count('checkout_attempts'),1);assert.equal(f.count('checkout_tax_modes'),1);
  const p=f.writes[0];assert.equal(p.get('automatic_tax[enabled]'),'true');assert.equal(p.get('line_items[0][price]'),policy.prices[plan].providerPriceId);assert.equal(p.get('billing_address_collection'),'required');assert.equal(p.has('payment_method_types[0]'),false);
  assert.equal(f.sql.prepare("SELECT state,amount_minor FROM checkout_attempts").get().state,'open');
  assert.equal(f.sql.prepare("SELECT amount_minor FROM checkout_attempts").get().amount_minor,f.base);
  assert.equal((await createTaxSandboxCheckout(f.args)).created,false);assert.equal(f.writes.length,1);
  assert.equal(f.count('payment_ledger'),0);
 }
});
test('missing marker, proposal, allowlist, live credentials, old price and wrong account all fail before Checkout POST',async t=>{
 for(const options of [{marker:false},{proposal:false},{}]){
  const f=fixture(t,options);
  if(options.marker===false||options.proposal===false){assert.equal((await createTaxSandboxCheckout(f.args)).created,false);assert.equal(f.count('checkout_attempts'),0);assert.equal(f.writes.length,0);}
  else{
   for(const patch of [{enabled:false},{origin:'https://businesscheckai.com'},{pairs:[]},{workspace:'other-w'},{secret:'sk_live_wrong'},{policy:{...policy,prices:{...policy.prices,business:{amountMinor:2900,providerPriceId:'price_old'}}}}]){
    assert.equal((await createTaxSandboxCheckout({...f.args,...patch})).created,false);assert.equal(f.count('checkout_attempts'),0);
   }
   assert.equal((await createTaxSandboxCheckout({...f.args,expectedAccountId:'acct_wrong'})).reason,'configuration_unavailable');assert.equal(f.writes.length,0);
   assert.equal(f.sql.prepare("SELECT state FROM checkout_attempts").get().state,'failed');
  }
 }
});
test('invalid tax settings or ambiguous POST cannot grant entitlements or create duplicate checkout',async t=>{
 const a=fixture(t);a.objects['/v1/tax/registrations'].data[0].country_options.us.state='IN';
 assert.equal((await createTaxSandboxCheckout(a.args)).reason,'configuration_unavailable');assert.equal(a.writes.length,0);assert.equal(a.count('payment_ledger'),0);
 const b=fixture(t);b.ambiguous();assert.equal((await createTaxSandboxCheckout(b.args)).reason,'reconciliation_required');
 assert.equal(b.sql.prepare("SELECT state FROM checkout_attempts").get().state,'uncertain');
 assert.equal((await createTaxSandboxCheckout(b.args)).created,false);assert.equal(b.writes.length,1);assert.equal(b.count('payment_ledger'),0);
});
test('invalid signature, forged tax/address, unsupported zero and unpaid completion do not activate',async t=>{
 for(const mode of ['invalid_signature','other_region','zero','unpaid','partial']){
  const f=fixture(t);assert.equal((await createTaxSandboxCheckout(f.args)).created,true);
  f.settle({region:mode==='other_region'?'IN':'KY',taxAmount:mode==='zero'?0:f.tax});
  if(mode==='unpaid')f.objects['/v1/checkout/sessions/cs_test_fixture'].payment_status='unpaid';
  if(mode==='partial')f.objects['/v1/charges/ch_fixture'].amount_captured=f.base;
  const before=f.calls.length,r=await f.event({signature:mode==='invalid_signature'?'invalid':undefined});
  assert.equal(r.applied,false,mode);if(mode==='invalid_signature')assert.equal(f.calls.length,before);
  assert.equal(f.count('subscription_tax_payments'),0);assert.equal(f.count('payment_ledger'),0);
 }
});
test('initial and renewal signed events reconstruct captured gross, preserve base, and are idempotent for both plans',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t,{plan});assert.equal((await createTaxSandboxCheckout(f.args)).created,true);f.settle();
  assert.deepEqual(await f.event(),{applied:true});
  assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_fixture'").get().gross_minor,f.gross);
  assert.equal(f.sql.prepare("SELECT amount_minor FROM checkout_attempts").get().amount_minor,f.base);
  assert.equal(f.sql.prepare("SELECT plan_key FROM billing_accounts").get().plan_key,plan);
  assert.equal((await f.event()).reason,'already_applied');assert.equal(f.count('payment_ledger'),1);
  const renew=f.settle({renewal:true});assert.deepEqual(await f.event({type:'invoice.paid',id:'evt_renewal',objectId:renew.invoiceId,at:now+month}),{applied:true});
  assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_renewal'").get().gross_minor,f.gross);
  assert.equal(f.sql.prepare("SELECT amount_minor FROM subscription_renewals").get().amount_minor,f.base);
  assert.equal(f.sql.prepare("SELECT period_end FROM billing_accounts").get().period_end,now+2*month);
  assert.equal((await f.event({type:'invoice.paid',id:'evt_renewal_other',objectId:renew.invoiceId,at:now+month})).reason,'already_applied');
  assert.equal(f.count('payment_ledger'),2);assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('signed tax expiry releases only a verified unpaid reservation with no subscription or payment',async t=>{
 const f=fixture(t);assert.equal((await createTaxSandboxCheckout(f.args)).created,true);
 f.objects['/v1/checkout/sessions/cs_test_fixture']={...f.session,status:'expired',expires_at:now,amount_total:null,subscription:'sub_wrong'};
 assert.equal((await f.event({type:'checkout.session.expired'})).applied,false);
 f.objects['/v1/checkout/sessions/cs_test_fixture'].subscription=null;
 assert.deepEqual(await f.event({type:'checkout.session.expired'}),{applied:true});
 assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'expired');assert.equal(f.count('payment_ledger'),0);
 assert.equal((await f.event({type:'checkout.session.expired'})).reason,'already_applied');
});

test('signed refund evidence for each approved initial purchase verifies gross only; never completes the review or changes entitlements',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t,{plan});assert.equal((await createTaxSandboxCheckout(f.args)).created,true);f.settle();assert.equal((await f.event()).applied,true);
  const event=patch=>f.event({type:'refund.updated',id:'evt_refund',objectId:'re_fixture',at:now+30,handler:reconcileTaxSandboxRefund,...patch});
  Object.assign(f.objects['/v1/charges/ch_fixture'],{refunded:true,amount_refunded:f.gross});
  Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{status:'canceled',ended_at:now+20});
  f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now+25};
  const calls=f.calls.length;assert.equal((await event({signature:'invalid'})).reason,'invalid_signature');assert.equal(f.calls.length,calls);
  assert.equal((await event()).verified,false);
  f.sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)").run(now+1);
  f.sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+10);
  const refund=f.objects['/v1/refunds/re_fixture'];refund.amount=f.base;
  assert.equal((await event()).verified,false);refund.amount=f.gross;refund.status='pending';
  assert.equal((await event()).verified,false);refund.status='succeeded';refund.livemode=true;
  assert.equal((await event()).verified,false);delete refund.livemode;
  refund.id='re_wrong';assert.equal((await event()).verified,false);refund.id='re_fixture';
  f.objects['/v1/charges/ch_fixture'].livemode=true;assert.equal((await event()).verified,false);f.objects['/v1/charges/ch_fixture'].livemode=false;
  assert.deepEqual(await event(),{verified:true,taxReportVerified:false,completionAllowed:false,baseMinor:f.base,taxMinor:f.tax,grossMinor:f.gross,currency:'USD'});
  assert.equal((await event()).verified,true);
  assert.equal(f.sql.prepare("SELECT status FROM refund_reviews WHERE id='review'").get().status,'approved');
  assert.equal(f.sql.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_fixture'").get().refunded_minor,0);
  assert.equal(f.sql.prepare("SELECT plan_key FROM billing_accounts WHERE workspace_id='w'").get().plan_key,plan);
  assert.equal(f.count('satisfaction_refund_completions'),0);assert.equal(f.count('account_restrictions'),0);assert.equal(f.writes.length,1);
 }
});

async function routeFixture(t,options={}){
 const f=fixture(t,{...options,dynamicSession:true});
 t.mock.method(Date,'now',()=>now*1000);
 t.mock.method(globalThis,'fetch',f.args.fetcher);
 const tokens={owner:'a'.repeat(64),other:'b'.repeat(64)};
 for(const account of Object.keys(tokens))f.sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(tokens[account]),account,now-60,now+3600);
 const env={DB:f.db,CUSTOMER_AUTH_ENABLED:'true',PAYMENT_SANDBOX_ORIGIN:origin,PAYMENT_SANDBOX_ENABLED:'true',STRIPE_TEST_SECRET:secret,STRIPE_TEST_WEBHOOK_SECRET:signing,PAYMENT_SANDBOX_TAX_MODE:taxMode,PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true',PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:'true',PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify(pairs),PAYMENT_SANDBOX_TAX_POLICY:JSON.stringify(policy),STRIPE_TEST_EXPECTED_ACCOUNT_ID:expectedAccountId,PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["other"]',PAYMENT_SANDBOX_POLICY:JSON.stringify(policy),PAYMENT_SANDBOX_TIPS:'true'};
 function call({account='owner',body,handler=body?paymentPost:paymentGet,host=origin,override={},query=''}={}){
  return handler({env:{...env,...override},request:new Request(host+'/api/sandbox'+query,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...(account?{Cookie:'__Host-bc_session='+tokens[account]}:{})},...(body?{body:JSON.stringify(body)}:{})})});
 }
 function webhook({type='checkout.session.completed',id='evt_fixture',object={id:'cs_test_fixture'},override={},signature,at=now,signedAt=at}={}){
  const b=JSON.stringify({object:'event',type,id,livemode:false,created:at,data:{object}});
  const sig=signature??'t='+signedAt+',v1='+createHmac('sha256',signing).update(signedAt+'.'+b).digest('hex');
  return webhookPost({env:{...env,...override},request:new Request(origin+'/api/stripe-webhook-sandbox',{method:'POST',body:b,headers:{'Stripe-Signature':sig}})});
 }
 return {...f,call,webhook,env};
}
test('deployed-style sandbox route gates tax checkout by exact allowlist, schema and flags without a legacy fallback',async t=>{
 const f=await routeFixture(t);
 const body={action:'subscription',workspace:'w',plan:'business'};
 const view=await (await f.call()).json();
 assert.equal(view.taxExclusive,true);assert.deepEqual(view.plans,[{plan:'business',amountMinor:1900},{plan:'business_plus',amountMinor:4900}]);
 assert.equal(view.workspaces[0].checkoutAvailable,true);assert.equal(view.workspaces[0].portalAvailable,false);assert.equal(view.workspaces[0].tipsAvailable,false);
 for(const patch of [{override:{PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false'}},{override:{PAYMENT_SANDBOX_TAX_MODE:undefined}},{override:{PAYMENT_SANDBOX_TAX_TEST_PAIRS:'[]'}},{override:{PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:'false'}},{account:'other'},{body:{...body,action:'tip'}},{body:{...body,action:'portal'}}]){
  assert.equal((await f.call({body,...patch})).status,409);
 }
 assert.equal((await f.call({body,account:null})).status,401);
 assert.equal((await f.call({body,host:'https://businesscheckai.com'})).status,503);
 assert.equal(f.writes.length,0);assert.equal(f.count('checkout_attempts'),0);
 const r=await f.call({body});assert.equal(r.status,200);assert.equal((await r.json()).url,f.session.url);
 assert.equal(f.count('checkout_tax_modes'),1);assert.equal(f.writes.length,1);
 assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'open');
 const held=await f.call();assert.equal(held.status,200);const heldView=await held.json();
 assert.equal(heldView.workspaces[0].checkoutAvailable,false);
 assert.equal(Object.hasOwn(heldView.workspaces[0],'checkout_clear'),false);
 assert.equal((await f.call({body})).status,409);
 assert.equal(f.writes.length,1);assert.equal(f.count('checkout_attempts'),1);
 assert.equal(f.count('payment_ledger'),0);assert.equal(f.count('billing_events'),0);
});
test('sandbox GET denies another checkout after an ambiguous provider submission without leaking the reservation',async t=>{
 const f=await routeFixture(t);const body={action:'subscription',workspace:'w',plan:'business'};
 assert.equal((await (await f.call()).json()).workspaces[0].checkoutAvailable,true);
 f.ambiguous();
 const first=await f.call({body});assert.equal(first.status,503);
 assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
 const get=await f.call();assert.equal(get.status,200);const view=await get.json();
 assert.equal(view.workspaces[0].checkoutAvailable,false);
 assert.deepEqual(Object.keys(view.workspaces[0]).sort(),['checkoutAvailable','id','name','plan','portalAvailable','tipsAvailable']);
 assert.equal((await f.call({body})).status,409);
 assert.equal(f.writes.length,1);assert.equal(f.count('checkout_attempts'),1);
 assert.equal(f.count('payment_ledger'),0);assert.equal(f.count('billing_events'),0);assert.equal(f.sql.prepare("SELECT count(*) AS n FROM billing_accounts WHERE plan_key<>'free' OR status<>'free' OR provider_subscription_id IS NOT NULL").get().n,0);
});
test('dormant staging rehearsal discards one accepted test-mode checkout before recording its session',async t=>{
 const f=await routeFixture(t),body={action:'subscription',workspace:'w',plan:'business'};
 const seal={account:'owner',workspace:'w',expectedAccountId};
 const active={PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify(seal)};
 for(const bad of [
  {override:{...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:'null'}},
  {override:{...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify({...seal,workspace:'other-w'})}},
  {override:{...active,PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify([...pairs,{account:'other',workspace:'other-w'}])}},
  {override:{...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'unexpected'}},
  {override:active,body:{...body,plan:'business_plus'}},
  {override:active,account:'other'},
  {override:active,host:'https://businesscheckai.com'},
  {override:{...active,STRIPE_TEST_SECRET:'sk_live_wrong'}}
 ]){
  const r=await f.call({body,...bad});assert.ok([409,503].includes(r.status));
  assert.equal(f.count('checkout_attempts'),0);assert.equal(f.calls.length,0);
 }
 const unavailable=await(await f.call({override:{...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:'null'}})).json();
 assert.equal(unavailable.workspaces[0].checkoutAvailable,false);
 const ready=await(await f.call({override:active})).json();
 assert.equal(ready.workspaces[0].checkoutAvailable,true);
 assert.deepEqual(ready.plans,[{plan:'business',amountMinor:1900}]);
 assert.equal(f.calls.length,0);
 const first=await f.call({body,override:active});assert.equal(first.status,503);
 assert.deepEqual(await first.json(),{error:'Tax checkout requires reconciliation.'});
 const attempt=f.sql.prepare('SELECT state,provider_session_id FROM checkout_attempts').get();
 assert.equal(attempt.state,'uncertain');assert.equal(attempt.provider_session_id,null);
 assert.equal(f.writes.length,1);
 const view=await(await f.call({override:active})).json();
 assert.equal(view.workspaces[0].checkoutAvailable,false);
 assert.equal((await f.call({body,override:active})).status,409);
 assert.equal(f.writes.length,1);assert.equal(f.count('checkout_attempts'),1);
 assert.equal(f.count('payment_ledger'),0);assert.equal(f.count('billing_events'),0);
 assert.equal(f.count('subscription_tax_payments'),0);
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM billing_accounts WHERE plan_key<>'free' OR status<>'free' OR provider_subscription_id IS NOT NULL").get().n,0);
});
test('staging response-loss rehearsal never substitutes for actual provider account preflight',async t=>{
 const f=await routeFixture(t),body={action:'subscription',workspace:'w',plan:'business'};
 const active={PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify({account:'owner',workspace:'w',expectedAccountId})};
 f.objects['/v1/account'].id='acct_wrong';
 const first=await f.call({body,override:active});assert.equal(first.status,503);
 assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'failed');
 assert.equal(f.writes.length,0);assert.equal(f.count('payment_ledger'),0);
 assert.equal(f.count('subscription_tax_payments'),0);
});
test('sealed operator recovery of an expired lost-response staging Checkout is atomic and idempotent',async t=>{
 const f=await routeFixture(t),original={account:'owner',workspace:'w',expectedAccountId};
 f.sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-sandbox-ambiguity-recovery-proposal.sql',import.meta.url),'utf8'));
 const active={PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify(original)};
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'},override:active})).status,503);
 const a=f.sql.prepare('SELECT * FROM checkout_attempts').get(),sessionId=f.session.id;
 assert.equal(a.state,'uncertain');assert.equal(a.provider_session_id,null);assert.equal(f.writes.length,1);
 const expiry={...f.session,status:'expired',payment_status:'unpaid',subscription:null,payment_intent:null,invoice:null,customer:null,
   after_expiration:null,recovered_from:null,payment_link:null,created:now,expires_at:now};
 f.objects['/v1/checkout/sessions/'+sessionId]=expiry;
 const linePath='/v1/checkout/sessions/'+sessionId+'/line_items';
 const price=f.objects['/v1/prices/price_business'];
 const line={id:'li_fixture',object:'item',quantity:1,amount_subtotal:1900,amount_total:1900,amount_discount:0,amount_tax:0,currency:'usd',price};
 f.objects[linePath]={object:'list',url:linePath,data:[line],has_more:false};
 const seal={...original,actor:'other',attemptId:a.id,sessionId,notAfter:now+600};
 const flags={...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_ENABLED:'true',
  PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify(seal)};
 const body={action:'recover_ambiguous_tax_expiry',attemptId:a.id,confirm:'RECOVER VERIFIED UNPAID STAGING CHECKOUT'};
 const recover=(patch={})=>f.call({handler:recoveryPost,account:'other',body,override:flags,...patch});
 const before=f.calls.length;
 for(const patch of [
  {override:{...flags,PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_ENABLED:'false'}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true'}},
  {override:{...flags,PAYMENT_SANDBOX_ENABLED:'true'}},
  {override:{...flags,LIVE_CHECKOUT_ENABLED:'true'}},
  {override:{...flags,PUBLIC_REGISTRATION_ENABLED:'true'}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_ENABLED:'true'}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true'}},
  {override:{...flags,STRIPE_TEST_SECRET:'sk_live_wrong'}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify({...seal,notAfter:now-1})}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify({...seal,actor:'owner'})}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify({...seal,expectedAccountId:'acct_mismatch'})}},
  {override:{...flags,PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify([...pairs,{account:'other',workspace:'other-w'}])}},
  {body:{...body,sessionId}}, {body:{...body,confirm:true}}, {account:'owner'}, {host:'https://businesscheckai.com'}
 ]){
  const r=await recover(patch);assert.ok([400,403,409,503].includes(r.status));
  assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),0);
 }
 assert.equal(f.calls.length,before);
 // The normal signed expiry cannot identify a missing stored session, and
 // normal legacy recovery also stays closed for the uncertain attempt.
 assert.equal((await f.webhook({type:'checkout.session.expired',object:{id:sessionId,metadata:expiry.metadata},override:{PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false'}})).status,503);
 assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
 const wrongProvider=f.objects['/v1/account'].id;f.objects['/v1/account'].id='acct_wrong';
 assert.equal((await recover()).status,409);f.objects['/v1/account'].id=wrongProvider;
 for(const p of [{livemode:true},{status:'open'},{payment_status:'paid'},{subscription:'sub_fixture'},{invoice:'in_fixture'},{payment_intent:'pi_fixture'},{customer:'cus_fixture'},{after_expiration:{recovery:{enabled:true}}},{recovered_from:'cs_test_other'},{amount_total:1910},{expires_at:now+1},{created:now-1},{client_reference_id:'other'},{metadata:{...expiry.metadata,workspace_id:'other-w'}}]){
  f.objects['/v1/checkout/sessions/'+sessionId]={...expiry,...p};assert.equal((await recover()).status,409,JSON.stringify(p));
  assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),0);
 }
 f.objects['/v1/checkout/sessions/'+sessionId]=expiry;
 for(const p of [{has_more:true},{data:[line,line]},{data:[{...line,quantity:2}]},{data:[{...line,price:{...price,id:'price_other'}}]},{data:[{...line,price:{...price,livemode:true}}]}]){
  f.objects[linePath]={object:'list',url:linePath,data:[line],has_more:false,...p};assert.equal((await recover()).status,409);
 }
 f.objects[linePath]={object:'list',url:linePath,data:[line],has_more:false};
 assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),0);
 // Fresh operator auth is required after the provider read too.
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async (url,opts)=>{const r=await originalFetch(url,opts);if(new URL(url).pathname===linePath){assert.equal(new URL(url).search,'?limit=2');f.sql.prepare("UPDATE account_sessions SET revoked_at=? WHERE account_id='other'").run(now);}return r;};
 assert.equal((await recover()).status,409);globalThis.fetch=originalFetch;
 assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),0);
 f.sql.exec("UPDATE account_sessions SET revoked_at=NULL WHERE account_id='other'");
 // A stale local attempt or monetary state arriving during provider read
 // prevents commit, even if provider evidence is otherwise exact.
 globalThis.fetch=async (url,opts)=>{const r=await originalFetch(url,opts);if(new URL(url).pathname===linePath)f.sql.prepare('UPDATE checkout_attempts SET updated_at=updated_at+1 WHERE id=?').run(a.id);return r;};
 assert.equal((await recover()).status,409);globalThis.fetch=originalFetch;
 f.sql.prepare('UPDATE checkout_attempts SET updated_at=? WHERE id=?').run(a.updated_at,a.id);
 assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),0);
 const success=await recover();assert.equal(success.status,200);
 assert.deepEqual(await success.json(),{testMode:true,recovered:true,replayed:false,charged:false,entitlementsChanged:false});
 assert.deepEqual({...f.sql.prepare('SELECT state,provider_session_id FROM checkout_attempts').get()},{state:'expired',provider_session_id:sessionId});
 const evidence=f.sql.prepare('SELECT * FROM sandbox_tax_ambiguity_recoveries').get();
 assert.equal(evidence.actor_id,'other');assert.equal(evidence.account_id,'owner');assert.equal(evidence.amount_minor,1900);assert.equal(evidence.session_id,sessionId);assert.equal(evidence.provider_account_id,expectedAccountId);
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM admin_audit WHERE action='recover_uncertain_sandbox_checkout'").get().n,1);
 const reads=f.calls.length;const again=await recover();assert.equal(again.status,200);assert.equal((await again.json()).replayed,true);assert.equal(f.calls.length,reads);
 assert.throws(()=>f.sql.exec('UPDATE sandbox_tax_ambiguity_recoveries SET observed_at=observed_at+1'));
 assert.throws(()=>f.sql.exec('DELETE FROM sandbox_tax_ambiguity_recoveries'));
 assert.equal(f.writes.length,1);assert.equal(f.count('payment_ledger'),0);assert.equal(f.count('billing_events'),0);assert.equal(f.count('initial_subscription_activations'),0);assert.equal(f.count('subscription_tax_payments'),0);
 assert.equal(f.sql.prepare("SELECT count(*) AS n FROM billing_accounts WHERE plan_key<>'free' OR status<>'free' OR provider_subscription_id IS NOT NULL").get().n,0);
 const closed=await f.call({override:{PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false'}});assert.equal(closed.status,503);
});
test('lost recovery acknowledgement reuses immutable proof and never issues a second write',async t=>{
 const f=await routeFixture(t),original={account:'owner',workspace:'w',expectedAccountId};
 f.sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-sandbox-ambiguity-recovery-proposal.sql',import.meta.url),'utf8'));
 const active={PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify(original)};
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'},override:active})).status,503);
 const a=f.sql.prepare('SELECT * FROM checkout_attempts').get(),sid=f.session.id;
 const sessionPath='/v1/checkout/sessions/'+sid,linePath=sessionPath+'/line_items';
 f.objects[sessionPath]={...f.session,status:'expired',subscription:null,payment_intent:null,invoice:null,customer:null,after_expiration:null,recovered_from:null,payment_link:null,created:now,expires_at:now};
 f.objects[linePath]={object:'list',url:linePath,has_more:false,data:[{id:'li_fixture',object:'item',quantity:1,amount_subtotal:1900,amount_total:1900,amount_discount:0,amount_tax:0,currency:'usd',price:f.objects['/v1/prices/price_business']}]};
 const override={...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify({...original,actor:'other',attemptId:a.id,sessionId:sid,notAfter:now+600})};
 const body={action:'recover_ambiguous_tax_expiry',attemptId:a.id,confirm:'RECOVER VERIFIED UNPAID STAGING CHECKOUT'};
 const recover=()=>f.call({account:'other',handler:recoveryPost,body,override});
 let insertCalls=0;const prepare=f.db.prepare;
 f.db.prepare=(query)=>{const stmt=prepare(query);if(!query.includes('INSERT INTO sandbox_tax_ambiguity_recoveries'))return stmt;
  return {...stmt,bind(...args){const bound=stmt.bind(...args);return {...bound,async run(){insertCalls++;await bound.run();throw Error('lost D1 acknowledgement');}}}};
 };
 assert.equal((await recover()).status,409);
 assert.equal(f.count('sandbox_tax_ambiguity_recoveries'),1);assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'expired');
 const n=f.calls.length,r=await recover();assert.equal(r.status,200);assert.equal((await r.json()).replayed,true);
 assert.equal(f.calls.length,n);assert.equal(insertCalls,1);assert.equal(f.writes.length,1);assert.equal(f.count('payment_ledger'),0);assert.equal(f.count('initial_subscription_activations'),0);
});
test('new ambiguity recovery proposal rejects a missing schema before any provider read',async t=>{
 const f=await routeFixture(t),original={account:'owner',workspace:'w',expectedAccountId};
 const active={PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_FIXTURE:JSON.stringify(original)};
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'},override:active})).status,503);
 const a=f.sql.prepare('SELECT * FROM checkout_attempts').get(),before=f.calls.length;
 const override={...active,PAYMENT_SANDBOX_TAX_AMBIGUITY_TEST_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true',PAYMENT_SANDBOX_INSPECTION_ENABLED:'true',PAYMENT_SANDBOX_RECOVERY_ENABLED:'true',PAYMENT_SANDBOX_TAX_AMBIGUITY_RECOVERY_FIXTURE:JSON.stringify({...original,actor:'other',attemptId:a.id,sessionId:f.session.id,notAfter:now+600})};
 const body={action:'recover_ambiguous_tax_expiry',attemptId:a.id,confirm:'RECOVER VERIFIED UNPAID STAGING CHECKOUT'};
 assert.equal((await f.call({account:'other',handler:recoveryPost,body,override})).status,409);
 assert.equal(f.calls.length,before);assert.equal(f.writes.length,1);assert.equal(f.sql.prepare('SELECT state FROM checkout_attempts').get().state,'uncertain');
});
test('sandbox GET uses the workspace-level unresolved-attempt index, not the requesting account',async t=>{
 for(const state of ['creating','open','uncertain','completed','expired','failed']){
  await t.test(state,async st=>{
   const f=await routeFixture(st);
   f.sql.exec("INSERT INTO memberships VALUES('w','other','owner')");
   const insert=f.sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
   insert.run('other-workspace','other-w','other','business','price_business',1900,'creating',null,now,now);
   assert.equal((await (await f.call()).json()).workspaces[0].checkoutAvailable,true);
   insert.run('same-workspace','w','other','business','price_business',1900,state,['open','completed'].includes(state)?'cs_test_shared':null,now,now);
   const read=await f.call();assert.equal(read.status,200);
   assert.equal((await read.json()).workspaces[0].checkoutAvailable,!['creating','open','uncertain'].includes(state),state);
   assert.equal(f.calls.length,0);assert.equal(f.count('payment_ledger'),0);
  });
 }
});
test('sandbox GET fails closed if checkout-attempt lookup cannot be read',async t=>{
 const f=await routeFixture(t);
 const missing={...f.db,prepare(query){if(/\bcheckout_attempts\b/i.test(query))throw Error('no such table: checkout_attempts');return f.db.prepare(query);}};
 const response=await f.call({override:{DB:missing}});
 assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'Sandbox billing unavailable.'});
 assert.equal(f.calls.length,0);assert.equal(f.count('payment_ledger'),0);
});
test('signed durable tax-mode checkout and refund monetary observation work through staging endpoints with independent checkout stop',async t=>{
 const f=await routeFixture(t);const body={action:'subscription',workspace:'w',plan:'business'};
 assert.equal((await f.call({body})).status,200);f.settle();
 const signed={object:{id:'cs_test_fixture',metadata:f.session.metadata}};
 assert.equal((await f.webhook({...signed,signature:'invalid'})).status,400);
 assert.equal((await f.webhook({...signed,override:{PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED:'false'}})).status,503);
 assert.equal(f.count('payment_ledger'),0);
 assert.equal((await f.webhook({...signed,override:{PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false'}})).status,200);
 assert.equal(f.count('payment_ledger'),1);assert.equal((await f.webhook(signed)).status,200);
 const purchase=f.sql.prepare('SELECT id FROM checkout_attempts').get().id;
 const get=await f.call({handler:refundGet,query:'?workspace=w'});assert.equal((await get.json()).purchases[0].amountMinor,f.gross);
 const requested=await f.call({handler:refundPost,body:{action:'request',workspace:'w',purchaseId:purchase,category:'satisfaction'}});assert.equal(requested.status,201);const reviewId=(await requested.json()).reviewId;
 const approved=await f.call({handler:refundPost,account:'other',body:{action:'approve',reviewId}});assert.equal(approved.status,200);
 Object.assign(f.objects['/v1/charges/ch_fixture'],{refunded:true,amount_refunded:f.gross});
 Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{status:'canceled',ended_at:now});
 f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now};
 const refund={type:'refund.updated',id:'evt_refund',object:{id:'re_fixture',payment_intent:'pi_fixture',status:'succeeded'}};
 const observation=await f.webhook(refund);assert.equal(observation.status,200);assert.deepEqual(await observation.json(),{received:true,taxReportPending:true});
 assert.equal((await f.webhook({...refund,id:'evt_refund_duplicate'})).status,200);
 assert.equal(f.count('sandbox_tax_refund_observations'),1);assert.equal(f.count('satisfaction_refund_completions'),0);
 assert.equal(f.sql.prepare('SELECT gross_minor FROM sandbox_tax_refund_observations').get().gross_minor,f.gross);
 assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);
 assert.equal(f.count('account_restrictions'),0);
 assert.throws(()=>f.sql.exec('UPDATE sandbox_tax_refund_observations SET tax_minor=0'));
 const cancel=await f.webhook({type:'customer.subscription.deleted',id:'evt_cancel',object:{id:'sub_fixture',metadata:f.session.metadata}});
 assert.equal(cancel.status,200);assert.deepEqual(await cancel.json(),{received:true,ignored:true});assert.equal(f.count('account_restrictions'),0);
});
test('tax-marked signed event is blocked before provider reads if proposal schema is absent',async t=>{
 const f=await routeFixture(t,{proposal:false});
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'}})).status,409);
 assert.equal((await f.webhook({object:{id:'cs_test_fixture',metadata:{purpose:'subscription',tax_mode:taxMode}}})).status,503);
 assert.equal(f.calls.length,0);
});

test('tax renewal routes from durable subscription even without event metadata',async t=>{
 const f=await routeFixture(t);assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'}})).status,200);f.settle();
 assert.equal((await f.webhook()).status,200);
 t.mock.method(Date,'now',()=> (now+month)*1000);
 const renew=f.settle({renewal:true}),event={type:'invoice.paid',id:'evt_renewal',object:{id:renew.invoiceId,parent:{type:'subscription_details',subscription_details:{subscription:'sub_fixture'}}},at:now+month};
 assert.equal((await f.webhook({...event,override:{PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false'}})).status,200);
 assert.equal(f.count('payment_ledger'),2);assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_renewal'").get().gross_minor,f.gross);
 assert.equal((await f.webhook({...event,id:'evt_renewal_replay'})).status,200);assert.equal(f.count('payment_ledger'),2);
});

test('tax renewal rejects an unpaid, partial, unsupported address or zero-tax invoice without advancing either plan',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t,{plan});
  assert.equal((await createTaxSandboxCheckout(f.args)).created,true);f.settle();
  assert.equal((await f.event()).applied,true);
  const at=now+month;
  for(const mode of ['changed_region','zero_tax','unpaid','partial_capture']){
   const renew=f.settle({renewal:true,region:mode==='changed_region'?'IN':'KY',taxAmount:mode==='zero_tax'?0:f.tax});
   if(mode==='unpaid')Object.assign(f.objects['/v1/invoices/'+renew.invoiceId],{status:'open',amount_paid:0,amount_remaining:f.gross});
   if(mode==='partial_capture')f.objects['/v1/charges/ch_fixture'].amount_captured=f.base;
   assert.equal((await f.event({type:'invoice.paid',id:'evt_'+mode,objectId:renew.invoiceId,at})).applied,false,mode);
   assert.equal(f.count('payment_ledger'),1);assert.equal(f.count('subscription_renewals'),0);
   assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,at);
  }
  const renew=f.settle({renewal:true});
  assert.deepEqual(await f.event({type:'invoice.paid',id:'evt_verified_renewal',objectId:renew.invoiceId,at}),{applied:true});
  assert.equal(f.count('payment_ledger'),2);
  assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,at+month);
 }
});
test('signed failed tax renewal retains paid-through date and later verified payment extends once',async t=>{
 const f=await routeFixture(t);
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan:'business'}})).status,200);f.settle();
 assert.equal((await f.webhook()).status,200);
 t.mock.method(Date,'now',()=> (now+month)*1000);
 const renew=f.settle({renewal:true});
 const invoice=f.objects['/v1/invoices/'+renew.invoiceId];
 Object.assign(invoice,{status:'open',attempted:true,amount_paid:0,amount_remaining:f.gross});
 f.objects['/v1/subscriptions/sub_fixture'].status='past_due';
 const event={type:'invoice.payment_failed',id:'evt_failed',object:{id:renew.invoiceId,parent:invoice.parent},at:now+month};
 const failed=await f.webhook(event);
 assert.equal(failed.status,200);
 assert.equal(f.count('subscription_notices'),1);
 assert.equal(f.sql.prepare('SELECT kind FROM subscription_notices').get().kind,'payment_failed');
 assert.equal(f.count('payment_ledger'),1);
 assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month);
 assert.equal((await f.webhook(event)).status,200);assert.equal(f.count('subscription_notices'),1);
 f.settle({renewal:true});
 assert.equal((await f.webhook({...event,type:'invoice.paid',id:'evt_paid_after_failure'})).status,200);
 assert.equal(f.count('payment_ledger'),2);
 assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+2*month);
 assert.equal((await f.webhook({...event,type:'invoice.paid',id:'evt_paid_after_failure'})).status,200);
 assert.equal(f.count('payment_ledger'),2);
});

// Fictional provider objects carrying *live-mode shape*, never a real live
// credential or provider request. The database has no staging marker and is
// disposable; no actual production database is accessed.
import {reconcileLiveTaxPaidEvent} from '../server-preparation/stripe-live-tax-payment-reconciliation.js';
import {reconcileLiveTaxLifecycle,verifyLiveTaxRefundEvent} from '../server-preparation/stripe-live-tax-lifecycle-refund.js';
function liveFixture(t,{plan='business',marker=false,proposal=true,taxMarked=true}={}){
 const f=fixture(t,{plan,marker,proposal});
 const secret='rk_'+'live_'+'x'.repeat(24),liveOrigin='https://businesscheckai.com',sessionId='cs_live_fixture';
 const env={DB:f.db,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_TAX_RECONCILIATION_ENABLED:'true',LIVE_TAX_MODE:taxMode,LIVE_TAX_COLLECTION_POLICY:JSON.stringify({country:'US',regions:['KY'],zeroTaxRules:[]}),STRIPE_LIVE_RESTRICTED_KEY:secret,STRIPE_LIVE_ACCOUNT_ID:expectedAccountId,STRIPE_LIVE_WEBHOOK_SECRET:signing,LIVE_SUBSCRIPTION_POLICY:JSON.stringify(policy),LIVE_CHECKOUT_ENABLED:'false',PUBLIC_REGISTRATION_ENABLED:'false',LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',LIVE_KY_ADDRESS_DIGEST_KEY:'01'.repeat(32)};
 const kyAdmission=proposal&&taxMarked&&!marker;
 if(kyAdmission){
  f.sql.exec(readFileSync(new URL('../server-preparation/stripe-live-ky-admission-proposal.sql',import.meta.url),'utf8'));
  f.sql.prepare("INSERT INTO live_ky_customer_provisions(workspace_id,account_id,provision_id,provider_account_id,state,created_at,updated_at) VALUES('w','owner','provision',?,'creating',?,?)").run(expectedAccountId,now,now);
  f.sql.exec("UPDATE live_ky_customer_provisions SET state='ready',customer_id='cus_fixture' WHERE workspace_id='w'");
 }
 f.sql.prepare('INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('attempt','w','owner',plan,policy.prices[plan].providerPriceId,f.base,now,now);
 if(proposal&&taxMarked)f.sql.prepare('INSERT INTO checkout_tax_modes VALUES(?,?,?)').run('attempt',marker?'sandbox':'live',taxMode);
 if(kyAdmission){
  const version='fictional-ky-1',digest=createHmac('sha256',Buffer.from(env.LIVE_KY_ADDRESS_DIGEST_KEY,'hex')).update(JSON.stringify([expectedAccountId,'owner','w','attempt','cus_fixture','kentucky_only',version,address.country,address.state,address.postal_code,address.city,address.line1,address.line2??''])).digest('hex');
  f.sql.prepare("INSERT INTO live_ky_checkout_admissions VALUES('attempt','w','owner','cus_fixture',?,?,?,'KY',?,?)").run(expectedAccountId,version,digest,now,now+300);
 }
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id=? WHERE id='attempt'").run(marker?'cs_test_fixture':sessionId);
 const calls=[];
 function convert(o){
  if(!o||typeof o!=='object')return;
  if(Object.hasOwn(o,'livemode'))o.livemode=true;
  for(const v of Object.values(o))convert(v);
 }
 function settle(options){
  const r=f.settle(options);
  for(const obj of Object.values(f.objects))convert(obj);
  Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{collection_method:'charge_automatically',pause_collection:{behavior:'keep_as_draft',resumes_at:null},cancel_at_period_end:false,cancel_at:null,ended_at:null});
  const s=f.objects['/v1/checkout/sessions/cs_test_fixture'];s.id=sessionId;
  f.objects['/v1/checkout/sessions/'+sessionId]=s;
  return r;
 }
 const fetcher=async(url,opts)=>{
  const u=new URL(url);calls.push({path:u.pathname,method:opts.method});
  assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,'Bearer '+secret);
  assert.ok(f.objects[u.pathname],u.pathname);return Response.json(f.objects[u.pathname]);
 };
 function event({type='checkout.session.completed',id='evt_live_initial',objectId=sessionId,at=now,signature,providerLive=true,override={},request=new Request(liveOrigin+'/api/stripe-webhook-live',{method:'POST'}),selectedFetcher=fetcher,handler=reconcileLiveTaxPaidEvent,object={id:objectId},previousAttributes}={}){
  const body=JSON.stringify({object:'event',livemode:providerLive,id,type,created:at,data:{object,previous_attributes:previousAttributes}});
  const sig=signature??'t='+at+',v1='+createHmac('sha256',signing).update(at+'.'+body).digest('hex');
  return handler({env:{...env,...override},request,rawBody:new TextEncoder().encode(body),signature:sig,now:at,fetcher:selectedFetcher});
 }
 return {...f,env,settle,event,calls,fetcher,sessionId};
}
test('draft live-shaped signed tax initial and renewal apply exact gross once, including when new checkout/registration are disabled',async t=>{
 for(const plan of ['business','business_plus']){
  const f=liveFixture(t,{plan});f.settle();
  assert.deepEqual(await f.event(),{applied:true});
  assert.equal(f.sql.prepare('SELECT plan_key FROM billing_accounts').get().plan_key,plan);
  assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_fixture'").get().gross_minor,f.gross);
  assert.equal(f.sql.prepare('SELECT amount_minor FROM checkout_attempts').get().amount_minor,f.base);
  const reads=f.calls.length;assert.equal((await f.event()).reason,'already_applied');assert.equal(f.calls.length,reads);
  assert.equal((await f.event({id:'evt_second_delivery'})).reason,'already_applied');assert.equal(f.count('payment_ledger'),1);
  assert.equal((await f.event({id:'evt_live_initial',objectId:'cs_live_other'})).reason,'reconciliation_required');
  const renewal=f.settle({renewal:true}),event={type:'invoice.paid',id:'evt_live_renewal',objectId:renewal.invoiceId,at:now+month};
  assert.deepEqual(await f.event(event),{applied:true});assert.equal(f.count('payment_ledger'),2);
  assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month*2);
  assert.equal(f.sql.prepare('SELECT amount_minor FROM subscription_renewals').get().amount_minor,f.base);
  assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_renewal'").get().gross_minor,f.gross);
  assert.equal((await f.event({...event,id:'evt_live_renewal_retry'})).reason,'already_applied');
  assert.equal((await f.event({at:now+month})).reason,'already_applied');assert.equal(f.count('payment_ledger'),2);
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('draft live tax adapter rejects signature, sandbox mode, wrong host, missing flags, incomplete schema and unreviewed tax policy before provider access',async t=>{
 for(const mode of ['bad_signature','test_event','host','flag','webhook','credentials','collection','marker','schema','scope','digest_key']){
  const f=liveFixture(t,{marker:mode==='marker',proposal:mode!=='schema'});f.settle();
  const patch={};if(mode==='bad_signature')patch.signature='invalid';
  if(mode==='test_event')patch.providerLive=false;
  if(mode==='host')patch.request=new Request('https://businesscheck-staging.pages.dev/api/stripe-webhook-live',{method:'POST'});
  if(mode==='flag')patch.override={LIVE_TAX_RECONCILIATION_ENABLED:'false'};
  if(mode==='webhook')patch.override={LIVE_WEBHOOK_RECONCILIATION_ENABLED:'false'};
  if(mode==='credentials')patch.override={STRIPE_LIVE_RESTRICTED_KEY:'rk_'+'test_'+'x'.repeat(24)};
  if(mode==='scope')patch.override={LIVE_TAX_ADMISSION_SCOPE:'50_states_and_dc'};
  if(mode==='digest_key')patch.override={LIVE_KY_ADDRESS_DIGEST_KEY:''};
  if(mode==='collection')patch.override={LIVE_TAX_COLLECTION_POLICY:JSON.stringify({country:'US',regions:['KY','IN'],zeroTaxRules:[]})};
  assert.equal((await f.event(patch)).applied,false,mode);assert.equal(f.calls.length,0,mode);assert.equal(f.count('payment_ledger'),0);
 }
});
test('draft live tax initial fails closed for missing durable mode, wrong provider, mismatched workspace, tax address, partial capture or unpaid invoice',async t=>{
 for(const mode of ['unmarked','wrong_account','test_account','wrong_workspace','tax_region','same_region_changed_address','wrong_checkout_address','zero','partial','unpaid','wrong_price']){
  const f=liveFixture(t,{taxMarked:mode!=='unmarked'});f.settle({region:mode==='tax_region'?'IN':'KY',taxAmount:mode==='zero'?0:f.tax});
  if(mode==='wrong_account')f.objects['/v1/account'].id='acct_other';
  if(mode==='test_account')f.objects['/v1/account'].livemode=false;
  if(mode==='wrong_workspace')f.objects['/v1/subscriptions/sub_fixture'].metadata={...f.objects['/v1/subscriptions/sub_fixture'].metadata,workspace_id:'other-w'};
  if(mode==='partial')f.objects['/v1/charges/ch_fixture'].amount_captured=f.base;
  if(mode==='unpaid')f.objects['/v1/invoices/in_fixture'].status='open';
  if(mode==='wrong_price')f.objects['/v1/subscriptions/sub_fixture'].items.data[0].price.id='price_wrong';
  if(mode==='same_region_changed_address')f.objects['/v1/invoices/in_fixture'].customer_address={...address,line1:'2 Example Street'};
  if(mode==='wrong_checkout_address')f.objects['/v1/checkout/sessions/'+f.sessionId].customer_details.address={...address,line1:'2 Example Street'};
  assert.equal((await f.event()).applied,false,mode);assert.equal(f.count('payment_ledger'),0,mode);
  assert.equal(f.count('initial_subscription_activations'),0);
 }
});
test('draft live tax renewal does not advance paid-through when invoice location changes or payment is partial; then recovers once',async t=>{
 const f=liveFixture(t);f.settle();assert.equal((await f.event()).applied,true);
 for(const mode of ['address','same_region_changed_address','partial','unpaid','zero']){
  const renewal=f.settle({renewal:true,region:mode==='address'?'IN':'KY',taxAmount:mode==='zero'?0:f.tax});
  if(mode==='same_region_changed_address')f.objects['/v1/invoices/in_renewal'].customer_address={...address,line1:'2 Example Street'};
  if(mode==='partial')f.objects['/v1/payment_intents/pi_renewal'].amount_received=f.base;
  if(mode==='unpaid')f.objects['/v1/invoices/in_renewal'].status='open';
  assert.equal((await f.event({type:'invoice.paid',id:'evt_'+mode,objectId:renewal.invoiceId,at:now+month})).applied,false);
  assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month);assert.equal(f.count('payment_ledger'),1);
 }
 const r=f.settle({renewal:true});
 assert.equal((await f.event({type:'invoice.paid',id:'evt_good',objectId:r.invoiceId,at:now+month})).applied,true);
 assert.equal(f.count('payment_ledger'),2);
});
test('draft live tax lost write acknowledgement reads exact ledger once; replay never repeats the insert',async t=>{
 const f=liveFixture(t);f.settle();
 const orig=f.db.prepare;let writes=0;
 f.env.DB={prepare(query){const s=orig(query);if(!query.includes('INSERT INTO subscription_tax_payments'))return s;
  return {bind(...args){const b=s.bind(...args);return {async run(){writes++;await b.run();throw Error('simulated lost response');}}}};
 }};
 assert.equal((await f.event()).reason,'already_applied');assert.equal(writes,1);
 assert.equal((await f.event()).reason,'already_applied');assert.equal(writes,1);assert.equal(f.count('payment_ledger'),1);
});

test('live tax payment failure and cancellation notices preserve paid-through, allow safe reversal, and end only at paid-through',async t=>{
 const f=liveFixture(t);f.settle();assert.equal((await f.event()).applied,true);
 const notice=p=>f.event({handler:reconcileLiveTaxLifecycle,override:{LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED:'true'},...p});
 const sub=f.objects['/v1/subscriptions/sub_fixture'];
 sub.cancel_at_period_end=true;
 const scheduled={type:'customer.subscription.updated',id:'evt_cancel_schedule',object:{id:'sub_fixture',cancel_at_period_end:true},previousAttributes:{cancel_at_period_end:false},at:now+10};
 assert.equal((await notice(scheduled)).applied,true);
 assert.equal((await notice(scheduled)).reason,'already_applied');
 assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month);
 sub.cancel_at_period_end=false;
 assert.equal((await notice({...scheduled,id:'evt_cancel_reverse',object:{id:'sub_fixture',cancel_at_period_end:false},previousAttributes:{cancel_at_period_end:true},at:now+20})).applied,true);
 const renew=f.settle({renewal:true}),inv=f.objects['/v1/invoices/'+renew.invoiceId];
 Object.assign(inv,{status:'open',attempted:true,amount_paid:0,amount_remaining:f.gross});
 f.objects['/v1/subscriptions/sub_fixture'].status='past_due';
 assert.equal((await notice({type:'invoice.payment_failed',id:'evt_tax_failed',objectId:renew.invoiceId,at:now+month-1})).applied,true);
 assert.equal(f.count('payment_ledger'),1);
 assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month);
 const renewalSub=f.objects['/v1/subscriptions/sub_fixture'];
 Object.assign(renewalSub,{status:'canceled',ended_at:now+month-1});
 const deletion={type:'customer.subscription.deleted',id:'evt_tax_deleted',objectId:'sub_fixture',at:now+month};
 assert.equal((await notice(deletion)).reason,'tax_refund_or_early_cancellation_pending');
 assert.equal(f.sql.prepare('SELECT status FROM billing_accounts').get().status,'active');
 renewalSub.ended_at=now+month;
 assert.equal((await notice(deletion)).applied,true);
 assert.equal(f.sql.prepare('SELECT status FROM billing_accounts').get().status,'free');
 assert.equal(f.count('subscription_notices'),4);
 assert.equal((await notice(deletion)).reason,'already_applied');
 assert.equal(f.count('account_restrictions'),0);
});

test('live tax lifecycle cannot bypass signature, independent flag, live account isolation, or exact durable subscription identity',async t=>{
 const f=liveFixture(t);f.settle();assert.equal((await f.event()).applied,true);
 const notice=p=>f.event({handler:reconcileLiveTaxLifecycle,type:'customer.subscription.updated',id:'evt_notice_reject',object:{id:'sub_fixture',cancel_at_period_end:true},previousAttributes:{cancel_at_period_end:false},at:now+10,override:{LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED:'true'},...p});
 const before=f.calls.length;
 for(const patch of [{signature:'invalid'},{providerLive:false},{override:{}},{request:new Request(origin+'/api/stripe-webhook-live',{method:'POST'})}]){
  assert.equal((await notice(patch)).applied,false);assert.equal(f.calls.length,before);
 }
 f.objects['/v1/account'].livemode=false;
 assert.equal((await notice()).applied,false);delete f.objects['/v1/account'].livemode;
 const sub=f.objects['/v1/subscriptions/sub_fixture'];
 sub.cancel_at_period_end=true;sub.metadata={...sub.metadata,workspace_id:'other-w'};
 assert.equal((await notice()).applied,false);
 assert.equal(f.count('subscription_notices'),0);
});

test('live tax refund verifies both full gross amounts only with exact original invoice and approved first purchase; no completion or restrictions',async t=>{
 for(const plan of ['business','business_plus']){
  const f=liveFixture(t,{plan});f.settle();assert.equal((await f.event()).applied,true);
  const event=p=>f.event({handler:verifyLiveTaxRefundEvent,type:'refund.updated',id:'evt_live_refund',objectId:'re_fixture',at:now+30,override:{LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true'},...p});
  Object.assign(f.objects['/v1/charges/ch_fixture'],{refunded:true,amount_refunded:f.gross});
  Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{status:'canceled',ended_at:now+20});
  const refund=f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now+25};
  const before=f.calls.length;
  assert.equal((await event({signature:'bad'})).reason,'invalid_signature');
  assert.equal((await event({override:{}})).reason,'live_tax_reconciliation_disabled');assert.equal(f.calls.length,before);
  assert.equal((await event()).verified,false);
  f.sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)").run(now+1);
  f.sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+10);
  for(const [key,value] of [['amount',f.base],['status','pending'],['livemode',false],['created',now+3],['charge','ch_wrong']]){
   const old=refund[key];refund[key]=value;assert.equal((await event()).verified,false,key);if(old===undefined)delete refund[key];else refund[key]=old;
  }
  const invoice=f.objects['/v1/invoices/in_fixture'];invoice.total=f.base;assert.equal((await event()).verified,false);invoice.total=f.gross;
  const result={verified:true,reason:'tax_report_review_required',taxReportVerified:false,completionAllowed:false,baseMinor:f.base,taxMinor:f.tax,grossMinor:f.gross,currency:'USD'};
  assert.deepEqual(await event(),result);assert.deepEqual(await event(),result);
  assert.equal(f.sql.prepare("SELECT status FROM refund_reviews WHERE id='review'").get().status,'approved');
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);
  assert.equal(f.count('satisfaction_refund_completions'),0);
  assert.equal(f.count('account_restrictions'),0);
  assert.equal(f.count('live_refund_execution_attempts'),0);
  assert.equal(f.count('live_payment_risk_observations'),0);
  assert.ok(f.calls.every(x=>x.method==='GET'));
 }
});

import {onRequestPost as liveWebhookPost} from '../functions/api/stripe-webhook-live.js';
test('draft live endpoint routes signed durable tax payments without metadata and blocks tax fallback when gates or schema are missing',async t=>{
 const f=liveFixture(t);f.settle();
 t.mock.method(globalThis,'fetch',f.fetcher);
 t.mock.method(Date,'now',()=>now*1000);
 function webhook({type='checkout.session.completed',id='evt_route_initial',object={id:f.sessionId},override={},at=now}={}){
  const body=JSON.stringify({object:'event',livemode:true,id,type,created:at,data:{object}});
  const sig='t='+at+',v1='+createHmac('sha256',signing).update(at+'.'+body).digest('hex');
  return liveWebhookPost({request:new Request('https://businesscheckai.com/api/stripe-webhook-live',{method:'POST',body,headers:{'Stripe-Signature':sig}}),env:{...f.env,...override}});
 }
 const noTaxFlags={LIVE_TAX_RECONCILIATION_ENABLED:'false',LIVE_TAX_MODE:'reviewed_no_collection'};
 assert.equal((await webhook({override:noTaxFlags})).status,503);
 assert.equal(f.count('payment_ledger'),0);
 assert.equal((await webhook()).status,200);
 assert.equal((await webhook()).status,200);
 assert.equal(f.count('payment_ledger'),1);
 const renew=f.settle({renewal:true});
 t.mock.method(Date,'now',()=> (now+month)*1000);
 const e={type:'invoice.paid',id:'evt_route_renew',object:{id:renew.invoiceId},at:now+month};
 assert.equal((await webhook({...e,override:noTaxFlags})).status,503);
 assert.equal(f.count('payment_ledger'),1);
 assert.equal((await webhook(e)).status,200);
 assert.equal(f.count('payment_ledger'),2);
 const sub=f.objects['/v1/subscriptions/sub_fixture'];
 sub.cancel_at_period_end=true;
 const reason=await webhook({type:'customer.subscription.updated',id:'evt_route_update',object:{id:sub.id,cancel_at_period_end:true},at:now+month});
 assert.equal(reason.status,503);
 assert.equal(f.count('subscription_notices'),0);
 assert.ok(f.calls.every(c=>c.method==='GET'));
});

test('draft live endpoint does not acknowledge a tax refund even with valid monetary evidence and flags',async t=>{
 const f=liveFixture(t);f.settle();assert.equal((await f.event()).applied,true);
 t.mock.method(globalThis,'fetch',f.fetcher);
 t.mock.method(Date,'now',()=> (now+30)*1000);
 Object.assign(f.objects['/v1/charges/ch_fixture'],{refunded:true,amount_refunded:f.gross});
 Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{status:'canceled',ended_at:now+20});
 f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now+25};
 f.sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)").run(now+1);
 f.sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+10);
 const body=JSON.stringify({object:'event',livemode:true,id:'evt_route_refund',type:'refund.updated',created:now+30,data:{object:{id:'re_fixture'}}});
 const sig='t='+(now+30)+',v1='+createHmac('sha256',signing).update((now+30)+'.'+body).digest('hex');
 for(const override of [{LIVE_TAX_RECONCILIATION_ENABLED:'false',LIVE_TAX_MODE:'reviewed_no_collection'},{LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true'}]){
  const r=await liveWebhookPost({request:new Request('https://businesscheckai.com/api/stripe-webhook-live',{method:'POST',body,headers:{'Stripe-Signature':sig}}),env:{...f.env,...override}});
  assert.equal(r.status,503);
  assert.equal(f.count('satisfaction_refund_completions'),0);
  assert.equal(f.count('account_restrictions'),0);
  assert.equal(f.count('live_payment_risk_observations'),0);
 }
});


test('signed paid initial webhook requires an indefinite provider renewal hold before accounting, and never enables or repeats collection',async t=>{
 for(const mode of ['disabled','verified','lost_response','unchanged','conflicting_hold','bad_payment']){
  const f=liveFixture(t);f.settle();
  const sub=f.objects['/v1/subscriptions/sub_fixture'];sub.pause_collection=mode==='conflicting_hold'?{behavior:'void',resumes_at:null}:null;
  if(mode==='bad_payment')f.objects['/v1/charges/ch_fixture'].amount_captured=f.base;
  let posts=0;
  const fetcher=async(url,opts)=>{
   if(opts.method==='GET')return f.fetcher(url,opts);
   assert.equal(opts.method,'POST');assert.equal(url,'https://api.stripe.com/v1/subscriptions/sub_fixture');
   assert.equal(opts.headers['Idempotency-Key'],'businesscheck/ky-renewal-hold/sub_fixture');
   assert.deepEqual([...new URLSearchParams(opts.body)],[['pause_collection[behavior]','keep_as_draft']]);
   assert.equal(f.count('payment_ledger'),0);posts++;
   if(mode==='unchanged')return Response.json(sub);
   sub.pause_collection={behavior:'keep_as_draft',resumes_at:null};
   if(mode==='lost_response')throw Error('Simulated lost provider response');
   return Response.json(sub);
  };
  const opts={selectedFetcher:fetcher,override:{LIVE_KY_RENEWAL_HOLD_ENABLED:mode==='disabled'?'false':'true'}};
  const result=await f.event(opts),allowed=['verified','lost_response'].includes(mode);
  assert.equal(result.applied,allowed,mode);
  assert.equal(posts,['verified','lost_response','unchanged'].includes(mode)?1:0,mode);
  assert.equal(f.count('payment_ledger'),allowed?1:0,mode);
  if(allowed){assert.equal((await f.event(opts)).reason,'already_applied');assert.equal(posts,1);}
 }
});

import {completeLiveTaxRefund} from '../server-preparation/stripe-live-tax-refund-completion.js';
test('production-shaped refund completion needs signed observation, exact independently reviewed Kentucky reversal and independent session; atomic, replay safe and read-only',async t=>{
 for(const plan of ['business','business_plus']){
  const f=liveFixture(t,{plan});f.settle();assert.equal((await f.event()).applied,true);
  f.sql.exec(readFileSync(new URL('../server-preparation/stripe-live-tax-refund-completion-proposal.sql',import.meta.url),'utf8'));
  const flags={CUSTOMER_AUTH_ENABLED:'true',LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true',LIVE_TAX_REFUND_OBSERVATION_ENABLED:'true',LIVE_TAX_REFUND_COMPLETION_ENABLED:'true',LIVE_TAX_REFUND_OPERATOR_ACCOUNTS:'["other"]'};
  const event=overrides=>f.event({handler:args=>verifyLiveTaxRefundEvent({...args,recordObservation:true}),type:'refund.updated',id:'evt_live_refund',objectId:'re_fixture',at:now+30,override:flags,...overrides});
  Object.assign(f.objects['/v1/charges/ch_fixture'],{refunded:true,amount_refunded:f.gross});
  Object.assign(f.objects['/v1/subscriptions/sub_fixture'],{status:'canceled',ended_at:now+20});
  f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now+25};
  f.sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)").run(now+1);
  f.sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+10);
  const tokens={owner:'a'.repeat(64),other:'b'.repeat(64)};
  for(const account of Object.keys(tokens))f.sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(tokens[account]),account,now-60,now+3600);
  const receipt={reviewId:'review',invoiceId:'in_fixture',refundId:'re_fixture',reportReference:'report_fixture',reportKind:'refund',environment:'live',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-f.base,reversedTaxMinor:-f.tax,reversedGrossMinor:-f.gross,reviewedBy:'other',verifiedAt:now+40};
  const complete=({actor='other',r=receipt,origin='https://businesscheckai.com',extra={},clock=()=>now+50}={})=>completeLiveTaxRefund({request:new Request('https://businesscheckai.com/api/future',{method:'POST',headers:{Origin:origin,Cookie:'__Host-bc_session='+tokens[actor]}}),env:{...f.env,...flags,LIVE_TAX_REFUND_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId,receipts:[r]}),...extra},reviewId:'review',clock,fetcher:f.fetcher});
  assert.equal((await complete()).completed,false);
  assert.equal((await event({signature:'invalid'})).verified,false);
  assert.equal((await event()).verified,true);
  assert.equal((await event()).verified,true);
  assert.equal(f.count('live_tax_refund_observations'),1);
  assert.equal(f.count('live_tax_refund_receipts'),0);
  assert.equal(f.count('satisfaction_refund_completions'),0);
  assert.throws(()=>f.sql.exec("UPDATE live_tax_refund_observations SET charge_id='ch_other'"));
  assert.equal((await complete({actor:'owner'})).completed,false);
  assert.equal((await complete({origin:'https://example.test'})).completed,false);
  assert.equal((await complete({r:{...receipt,region:'IN'}})).completed,false);
  assert.equal((await complete({r:{...receipt,reversedTaxMinor:-f.tax-1,reversedGrossMinor:-f.gross-1}})).completed,false);
  assert.equal((await complete({extra:{LIVE_TAX_REFUND_COMPLETION_ENABLED:'false'}})).completed,false);
  assert.equal((await complete({r:{...receipt,verifiedAt:now+10}})).completed,false);
  f.sql.exec("CREATE TRIGGER fictional_audit_failure BEFORE INSERT ON admin_audit WHEN NEW.action='verify_live_tax_refund_receipt' BEGIN SELECT RAISE(ABORT,'fault'); END;");
  assert.equal((await complete()).completed,false);
  assert.equal(f.count('live_tax_refund_receipts'),0);
  assert.equal(f.count('account_restrictions'),0);
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);
  f.sql.exec('DROP TRIGGER fictional_audit_failure');
  assert.deepEqual(await complete(),{status:200,completed:true,alreadyCompleted:false});
  assert.deepEqual(await complete(),{status:200,completed:true,alreadyCompleted:true});
  assert.deepEqual(await event(),{verified:true,reason:'already_completed',taxReportVerified:true,completionAllowed:false});
  assert.equal((await event({id:'evt_second_refund_notice'})).reason,'already_completed');
  f.objects['/v1/refunds/re_fixture'].amount=f.base;
  assert.equal((await event()).verified,false);
  f.objects['/v1/refunds/re_fixture'].amount=f.gross;
  assert.equal(f.count('live_tax_refund_receipts'),1);
  assert.equal(f.count('satisfaction_refund_completions'),1);
  assert.equal(f.count('account_restrictions'),1);
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,f.gross);
  assert.ok(f.calls.every(c=>c.method==='GET'));
 }
});

import {executeApprovedKyTaxRefund} from '../server-preparation/stripe-live-ky-refund-release.js';
async function executableKyRefundFixture(t,plan='business'){
 const f=liveFixture(t,{plan});f.settle();assert.equal((await f.event()).applied,true);
 for(const file of ['stripe-live-ky-renewal-release-proposal.sql','stripe-live-tax-refund-completion-proposal.sql','stripe-live-ky-refund-release-proposal.sql'])f.sql.exec(readFileSync(new URL('../server-preparation/'+file,import.meta.url),'utf8'));
 f.sql.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)").run(now+1);
 f.sql.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+10);
 const tokens={owner:'a'.repeat(64),other:'b'.repeat(64)};
 for(const account of Object.keys(tokens))f.sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(tokens[account]),account,now-60,now+3600);
 const env={...f.env,CUSTOMER_AUTH_ENABLED:'true',LIVE_KY_REFUND_EXECUTION_ENABLED:'true',LIVE_KY_REFUND_RELEASE_READY:'true',LIVE_KY_RELEASE_MONITOR_READY:'true',LIVE_TAX_REFUND_COMPLETION_ENABLED:'true',LIVE_TAX_REFUND_OBSERVATION_ENABLED:'true',LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true',LIVE_KY_REFUND_EXECUTION_OPERATORS:'["other"]',LIVE_TAX_REFUND_OPERATOR_ACCOUNTS:'["other"]'};
 const sub=f.objects['/v1/subscriptions/sub_fixture'],inv=f.objects['/v1/invoices/in_fixture'],charge=f.objects['/v1/charges/ch_fixture'],writes=[];
 let failure=null,otherInvoice=false,pendingItem=false,onGet=null;
 const fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.redirect,'manual');
  if(opts.method==='GET'){
   if(onGet)onGet(u);
   if(u.pathname==='/v1/subscriptions') {assert.equal(u.search,'?customer=cus_fixture&status=all&limit=2');return Response.json(list(sub));}
   if(u.pathname==='/v1/invoices') {assert.equal(u.search,'?customer=cus_fixture&limit=2');return Response.json(otherInvoice?{object:'list',has_more:true,data:[inv]}:list(inv));}
   if(u.pathname==='/v1/invoiceitems') {assert.equal(u.search,'?customer=cus_fixture&pending=true&limit=1');return Response.json({object:'list',has_more:false,data:pendingItem?[{id:'ii_fixture'}]:[]});}
   return f.fetcher(url,opts);
  }
  writes.push({method:opts.method,path:u.pathname});
  if(opts.method==='DELETE'){
   assert.equal(u.pathname,'/v1/subscriptions/sub_fixture');assert.equal(u.search,'?invoice_now=false&prorate=false');
   assert.equal(f.sql.prepare('SELECT state FROM live_ky_refund_releases').get().state,'canceling');
   assert.equal(f.count('satisfaction_refund_completions'),0);
   Object.assign(sub,{status:'canceled',ended_at:now+25});
   if(failure==='cancel_lost')throw Error('fictional lost cancellation response');
   return Response.json(sub);
  }
  assert.equal(opts.method,'POST');assert.equal(u.pathname,'/v1/refunds');
  assert.equal(opts.headers['Idempotency-Key'],'businesscheck/ky-tax-refund/review');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(opts.body)),{payment_intent:'pi_fixture',amount:String(f.gross),reason:'requested_by_customer'});
  assert.equal(f.sql.prepare('SELECT state FROM live_ky_refund_releases').get().state,'refunding');assert.equal(f.count('account_restrictions'),0);
  Object.assign(charge,{refunded:true,amount_refunded:f.gross});
  const refund=f.objects['/v1/refunds/re_fixture']={object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:f.gross,status:'succeeded',created:now+35};
  if(failure==='refund_lost')throw Error('fictional lost refund response');
  return Response.json(refund);
 };
 const action=(phase,{actor='other',extra={},confirm=phase==='cancel'?'CANCEL APPROVED SUBSCRIPTION':'REFUND EXACT GROSS',requestOrigin='https://businesscheckai.com',selectedFetcher=fetcher,clock=()=>now+(phase==='cancel'?30:40)}={})=>
  executeApprovedKyTaxRefund({env:{...env,...extra},request:new Request('https://businesscheckai.com/api/future',{method:'POST',headers:{Origin:requestOrigin,Cookie:'__Host-bc_session='+tokens[actor]}}),reviewId:'review',phase,confirmation:confirm,clock,fetcher:selectedFetcher});
 return {...f,env,sub,inv,charge,writes,fetcher,action,tokens,fail:v=>failure=v,extraInvoice:v=>otherInvoice=v,pendingItem:v=>pendingItem=v,onGet:fn=>onGet=fn};
}

test('draft KY operator two-stage cancellation and exact taxed invoice refund for both plans; signed report alone completes policy',async t=>{
 for(const plan of ['business','business_plus']){
  const f=await executableKyRefundFixture(t,plan);
  assert.equal((await f.action('refund')).advanced,false);
  assert.equal((await f.action('cancel',{actor:'owner'})).advanced,false);
  assert.equal((await f.action('cancel',{extra:{LIVE_KY_REFUND_EXECUTION_ENABLED:'false'}})).advanced,false);
  assert.equal((await f.action('cancel',{requestOrigin:'https://example.test'})).advanced,false);
  assert.equal((await f.action('cancel',{confirm:'yes'})).advanced,false);
  f.extraInvoice(true);assert.equal((await f.action('cancel')).advanced,false);f.extraInvoice(false);
  f.pendingItem(true);assert.equal((await f.action('cancel')).advanced,false);f.pendingItem(false);
  assert.equal(f.writes.length,0);
  assert.deepEqual(await f.action('cancel'),{advanced:true,completed:false,reason:'cancellation_verified'});
  assert.equal((await f.action('cancel')).advanced,false);
  assert.equal(f.sql.prepare('SELECT state FROM live_ky_refund_releases').get().state,'canceled');
  assert.deepEqual(await f.action('refund'),{advanced:true,completed:false,reason:'refund_submitted_awaiting_signed_event_and_tax_report'});
  assert.equal((await f.action('refund')).advanced,false);
  assert.deepEqual(f.writes,[{method:'DELETE',path:'/v1/subscriptions/sub_fixture'},{method:'POST',path:'/v1/refunds'}]);
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);
  assert.equal(f.count('account_restrictions'),0);
  assert.equal(f.sql.prepare("SELECT status FROM refund_reviews WHERE id='review'").get().status,'approved');
  const event=await f.event({handler:args=>verifyLiveTaxRefundEvent({...args,recordObservation:true}),type:'refund.updated',id:'evt_live_refund',objectId:'re_fixture',at:now+45,override:f.env});
  assert.equal(event.verified,true);
  const receipt={reviewId:'review',invoiceId:'in_fixture',refundId:'re_fixture',reportReference:'report_fixture',reportKind:'refund',environment:'live',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-f.base,reversedTaxMinor:-f.tax,reversedGrossMinor:-f.gross,reviewedBy:'other',verifiedAt:now+50};
  const complete=await completeLiveTaxRefund({request:new Request('https://businesscheckai.com/api/future',{method:'POST',headers:{Origin:'https://businesscheckai.com',Cookie:'__Host-bc_session='+f.tokens.other}}),env:{...f.env,LIVE_TAX_REFUND_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId,receipts:[receipt]})},reviewId:'review',clock:()=>now+60,fetcher:f.fetcher});
  assert.equal(complete.completed,true);assert.equal(f.count('account_restrictions'),1);
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,f.gross);
 }
});
test('draft KY refund provider outcome ambiguity never retries, stale eligibility and revoked session stop financial writes',async t=>{
 for(const failure of ['cancel_lost','refund_lost']){
  const f=await executableKyRefundFixture(t);
  if(failure==='refund_lost')assert.equal((await f.action('cancel')).advanced,true);
  f.fail(failure);
  const phase=failure==='cancel_lost'?'cancel':'refund';
  assert.equal((await f.action(phase)).advanced,false);
  assert.equal(f.sql.prepare('SELECT state FROM live_ky_refund_releases').get().state,'uncertain');
  const writes=f.writes.length;
  assert.equal((await f.action(phase)).advanced,false);assert.equal(f.writes.length,writes);
 }
 const f=await executableKyRefundFixture(t);
 assert.equal((await f.action('cancel')).advanced,true);
 f.sql.exec("UPDATE account_sessions SET revoked_at=1800000030 WHERE account_id='other'");
 assert.equal((await f.action('refund')).advanced,false);
 assert.equal(f.writes.length,1);
 const g=await executableKyRefundFixture(t);
 g.onGet(()=>{if(g.count('live_ky_refund_releases')===1)g.sql.exec("UPDATE refund_reviews SET status='declined' WHERE id='review'");});
 assert.equal((await g.action('cancel')).advanced,false);
 assert.equal(g.writes.length,0);assert.equal(g.sql.prepare('SELECT state FROM live_ky_refund_releases').get().state,'uncertain');
 const h=await executableKyRefundFixture(t);
 const concurrent=await Promise.all([h.action('cancel'),h.action('cancel')]);
 assert.equal(concurrent.filter(x=>x.advanced).length,1);assert.equal(h.writes.length,1);
 const concurrentRefund=await Promise.all([h.action('refund'),h.action('refund')]);
 assert.equal(concurrentRefund.filter(x=>x.advanced).length,1);assert.equal(h.writes.length,2);
});

test('commercial operator endpoint stays closed by default; layered authorization, strict payloads, exact refund and private monitoring',async t=>{
 const {onRequestPost}=await import('../functions/api/ky-commercial-operator.js');
 const f=await executableKyRefundFixture(t);
 let at=now+30;
 t.mock.method(Date,'now',()=>at*1000);
 t.mock.method(globalThis,'fetch',f.fetcher);
 const extras={LIVE_KY_OPERATOR_API_ENABLED:'true',LIVE_KY_OPERATOR_API_ACCOUNTS:'["other"]',LIVE_KY_RELEASE_MONITOR_ENABLED:'true',LIVE_KY_MONITOR_OPERATOR_ACCOUNTS:'["other"]'};
 const post=(body,{actor='other',override={},origin='https://businesscheckai.com',noCookie=false}={})=>onRequestPost({env:{...f.env,...extras,...override},request:new Request('https://businesscheckai.com/api/ky-commercial-operator',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(noCookie?{}:{Cookie:'__Host-bc_session='+f.tokens[actor]})},body:JSON.stringify(body)})});
 const cancel={action:'refund-cancel',reviewId:'review',confirmation:'CANCEL APPROVED SUBSCRIPTION'},refund={action:'refund-submit',reviewId:'review',confirmation:'REFUND EXACT GROSS'},scan={action:'monitor',kind:'refund',cursor:'',limit:1};
 assert.equal((await post(cancel,{override:{LIVE_KY_OPERATOR_API_ENABLED:'false'}})).status,503);
 assert.equal((await post(cancel,{actor:'owner'})).status,403);
 assert.equal((await post(cancel,{noCookie:true})).status,401);
 assert.equal((await post(cancel,{origin:'https://example.test'})).status,403);
 assert.equal((await post(cancel,{override:{LIVE_KY_REFUND_EXECUTION_OPERATORS:'["owner"]'}})).status,403);
 assert.equal((await post({...cancel,amount:19})).status,400);
 assert.equal((await post({...scan,limit:1000})).status,400);
 assert.equal(f.writes.length,0);
 const empty=await post(scan);assert.equal(empty.status,200);assert.equal(empty.headers.get('Cache-Control'),'no-store');assert.equal((await empty.json()).checked,0);
 assert.equal((await post(cancel)).status,200);
 assert.equal((await post(cancel)).status,503);
 const awaiting=await (await post(scan)).json();assert.deepEqual(awaiting.items,[{reference:'review',state:'canceled',reason:'operator_refund_review'}]);assert.equal(awaiting.paymentAllowed,false);
 at=now+40;
 assert.equal((await post(refund)).status,200);assert.equal((await post(refund)).status,503);
 assert.equal((await (await post(scan)).json()).items[0].reason,'awaiting_signed_refund');
 at=now+45;
 assert.equal((await f.event({handler:args=>verifyLiveTaxRefundEvent({...args,recordObservation:true}),type:'refund.updated',id:'evt_live_refund',objectId:'re_fixture',at,override:f.env})).verified,true);
 assert.equal((await (await post(scan)).json()).items[0].reason,'tax_report_review_required');
 assert.equal((await post({action:'refund-complete',reviewId:'review',confirmation:'RECONCILE REVIEWED TAX REFUND',reportReference:'forged'})).status,400);
 assert.equal(f.writes.length,2);assert.equal(f.count('account_restrictions'),0);
 at=now+60;
 const receipt={reviewId:'review',invoiceId:'in_fixture',refundId:'re_fixture',reportReference:'report_fixture',reportKind:'refund',environment:'live',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-f.base,reversedTaxMinor:-f.tax,reversedGrossMinor:-f.gross,reviewedBy:'other',verifiedAt:now+50};
 const completion={action:'refund-complete',reviewId:'review',confirmation:'RECONCILE REVIEWED TAX REFUND'};
 assert.equal((await post(completion)).status,503);
 assert.equal((await post(completion,{override:{LIVE_TAX_REFUND_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId,receipts:[receipt]})}})).status,200);
 assert.equal((await (await post(scan)).json()).items[0].reason,'reconciled');
 assert.equal(f.writes.length,2);assert.equal(f.count('account_restrictions'),1);
});

// A real provider test clock can advance its event/invoice timestamps beyond
// wall time. Keep the webhook HMAC timestamp at wall time; allow logical time
// only for two exact configured fictional staging fixtures, never production.
for(const plan of ['business','business_plus'])test('isolated clock renewal atomically records traceable '+plan+' payment without changing wall-time signature protection',async t=>{
 const f=await routeFixture(t,{plan});
 assert.equal((await f.call({body:{action:'subscription',workspace:'w',plan}})).status,200);
 f.settle();assert.equal((await f.webhook()).status,200);
 const attempt=f.sql.prepare('SELECT id FROM checkout_attempts').get().id;
 const renewal=f.settle({renewal:true}),clock='clock_fixture',target=now+month+3600;
 const inv=f.objects['/v1/invoices/'+renewal.invoiceId],sub=f.objects['/v1/subscriptions/sub_fixture'];
 Object.assign(inv,{test_clock:clock});Object.assign(sub,{test_clock:clock});
 f.objects['/v1/customers/cus_fixture']={object:'customer',id:'cus_fixture',livemode:false,test_clock:clock};
 f.objects['/v1/test_helpers/test_clocks/'+clock]={object:'test_helpers.test_clock',id:clock,livemode:false,frozen_time:target,status:'ready'};
 const config={expectedAccountId,expiresAt:now+3600,bindings:[{account:'owner',workspace:'w',attemptId:attempt,customerId:'cus_fixture',subscriptionId:'sub_fixture',clockId:clock,previousEnd:now+month,allowedThrough:target}]};
 const override={PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED:'true',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_ENABLED:'true',PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_BINDINGS:JSON.stringify(config)};
 const event={type:'invoice.paid',id:'evt_clock_renewal',object:{object:'invoice',id:inv.id,customer:inv.customer,test_clock:clock,billing_reason:'subscription_cycle',parent:inv.parent},at:plan==='business'?now:target,signedAt:now};
 const verifyNoWrite=()=>{assert.equal(f.count('payment_ledger'),1);assert.equal(f.count('subscription_renewals'),0);assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+month);};
 // Missing proof schema, disabled/expired config, future signature and checkout
 // open must all fail without granting access or recording a second payment.
 assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();
 f.sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-sandbox-renewal-clock-proposal.sql',import.meta.url),'utf8'));
 for(const patch of [
  {override:{...override,PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_ENABLED:'false'}},
  {override:{...override,PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_BINDINGS:JSON.stringify({...config,expiresAt:now})}},
  {override:{...override,PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'true'}},
  {override:{...override,PAYMENT_SANDBOX_ENABLED:'true'}},
  {override:{...override,PAYMENT_SANDBOX_ORIGIN:'https://businesscheckai.com'}},
  {override,signature:'invalid'},
  {override,signedAt:target},
  {override,object:{...event.object,test_clock:'clock_other'}},
  {override,object:{...event.object,customer:'cus_other'}}
 ]){
  assert.notEqual((await f.webhook({...event,...patch})).status,200);verifyNoWrite();assert.equal(f.count('sandbox_tax_renewal_clock_evidence'),0);
 }
 const clockObj=f.objects['/v1/test_helpers/test_clocks/'+clock];
 clockObj.status='advancing';assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();clockObj.status='ready';
 clockObj.frozen_time=target+1;assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();clockObj.frozen_time=target;
 f.objects['/v1/customers/cus_fixture'].test_clock='clock_wrong';assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();f.objects['/v1/customers/cus_fixture'].test_clock=clock;
 inv.amount_paid=f.base;assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();inv.amount_paid=f.gross;
 // A proof failure must roll back the tax row, underlying renewal/ledger
 // triggers, and paid-through extension, not leave an unaudited simulation.
 f.sql.exec("CREATE TRIGGER test_reject_clock_evidence BEFORE INSERT ON sandbox_tax_renewal_clock_evidence BEGIN SELECT RAISE(ABORT,'fixture proof failure'); END;");
 assert.equal((await f.webhook({...event,override})).status,503);verifyNoWrite();assert.equal(f.count('sandbox_tax_renewal_clock_evidence'),0);
 f.sql.exec('DROP TRIGGER test_reject_clock_evidence');
 assert.equal((await f.webhook({...event,override})).status,200);
 assert.equal(f.count('subscription_renewals'),1);assert.equal(f.count('payment_ledger'),2);assert.equal(f.count('sandbox_tax_renewal_clock_evidence'),1);
 assert.equal(f.sql.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_renewal'").get().gross_minor,f.gross);
 assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,now+2*month);
 assert.deepEqual({...f.sql.prepare('SELECT event_id,clock_id,frozen_time,wall_verified_at,previous_end,event_created FROM sandbox_tax_renewal_clock_evidence').get()},{event_id:'evt_clock_renewal',clock_id:clock,frozen_time:target,wall_verified_at:now,previous_end:now+month,event_created:event.at});
 assert.throws(()=>f.sql.exec('UPDATE sandbox_tax_renewal_clock_evidence SET frozen_time=frozen_time+1'));
 assert.equal((await f.webhook({...event,override})).status,200);
 assert.equal((await f.webhook({...event,id:'evt_clock_duplicate',override})).status,200);
 assert.equal(f.count('subscription_renewals'),1);assert.equal(f.count('payment_ledger'),2);
 assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
