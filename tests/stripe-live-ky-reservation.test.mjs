import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {prepareLiveKyCustomer,reserveLiveKyTaxCheckout,recheckLiveKyTaxCheckout,createLiveKyTaxCheckout} from '../server-preparation/stripe-live-ky-reservation.js';
const origin='https://businesscheckai.com',now=1800000000,account='acct_fixture',key='rk_live_fictionalfixturekey',mode='stripe_automatic_exclusive';
const address={country:'US',state:'KY',postal_code:'40601',city:'Fictional',line1:'1 Example Street',line2:null};
const token='a'.repeat(64),hash=createHash('sha256').update(token).digest('hex'),digestKey=new Uint8Array(32).fill(1);
const rawPolicy=JSON.stringify({country:'US',region:'KY',scope:'kentucky_only',version:'fictional-ky-1',reviewedAt:now-1,expiresAt:now+86400,productTaxCode:'txcd_10103001',collection:'required',
 ownerScopeReviewRef:'fictional-owner',businessFactsReviewRef:'fictional-facts',productReviewRef:'fictional-product',stateReviewRef:'fictional-state',localReviewRef:'fictional-local',registrationReviewRef:'fictional-registration'});
function fixture(t,{marker=false,proposal=true}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 const dir=new URL('../database/',import.meta.url);
 for(const f of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(f,dir),'utf8'));
 sql.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'),('other-w','Other'); INSERT INTO memberships VALUES('w','owner','owner'),('other-w','other','owner');");
 sql.prepare("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'owner',?,?)").run(hash,now-10,now+3600);
 sql.exec(readFileSync(new URL('../server-preparation/stripe-tax-ledger-proposal.sql',import.meta.url),'utf8'));
 if(proposal)sql.exec(readFileSync(new URL('../server-preparation/stripe-live-ky-admission-proposal.sql',import.meta.url),'utf8'));
 if(marker)sql.exec("INSERT INTO payment_sandbox_environment VALUES(1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 const f={sql,calls:[],posts:[],ambiguous:false,onRead:null};
 const statement=(q,args=[])=>({bind(...a){return statement(q,a)},exec(){
  const s=sql.prepare(q);return {success:true,results:/\bRETURNING\b|^\s*SELECT/i.test(q)?s.all(...args):(s.run(...args),[])};
 },async run(){return this.exec()},async all(){return this.exec()},async first(){return sql.prepare(q).get(...args)??null}});
 const db={prepare:statement,async batch(stmts){sql.exec('BEGIN');try{const r=stmts.map(s=>s.exec());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
 const env={DB:db,LIVE_TAX_KY_PREPARATION_ENABLED:'true',LIVE_CHECKOUT_ENABLED:'false',PUBLIC_REGISTRATION_ENABLED:'false',CUSTOMER_AUTH_ENABLED:'true',
 LIVE_TAX_MODE:mode,LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',LIVE_KY_TAX_REVIEW:rawPolicy,LIVE_TAX_PREFLIGHT_ENABLED:'true',
 STRIPE_LIVE_RESTRICTED_KEY:key,STRIPE_LIVE_ACCOUNT_ID:account,LIVE_TAX_REVIEWED_PRODUCT_CODE:'txcd_10103001',
 LIVE_SUBSCRIPTION_POLICY:JSON.stringify({currency:'USD',interval:'month',prices:{business:{amountMinor:1900,providerPriceId:'price_business'},business_plus:{amountMinor:4900,providerPriceId:'price_pro'}}})};
 const objects={
 '/v1/account':{object:'account',id:account,country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'},requirements:{disabled_reason:null,currently_due:[]}},
 '/v1/tax/settings':{object:'tax.settings',livemode:true,status:'active',head_office:{address:{country:'US',state:'KY'}}},
 '/v1/tax/registrations':{object:'list',has_more:false,data:[{object:'tax.registration',livemode:true,status:'active',country:'US',country_options:{us:{state:'KY',type:'state_sales_tax'}}}]}
 };
 for(const [slug,base] of [['business',1900],['pro',4900]]){
  objects['/v1/prices/price_'+slug]={object:'price',id:'price_'+slug,livemode:true,active:true,currency:'usd',unit_amount:base,tax_behavior:'exclusive',type:'recurring',billing_scheme:'per_unit',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},product:'prod_'+slug};
  objects['/v1/products/prod_'+slug]={object:'product',id:'prod_'+slug,livemode:true,active:true,default_price:'price_'+slug,tax_code:'txcd_10103001'};
 }
 const customer={object:'customer',id:'cus_fixture',livemode:true,default_source:null,invoice_settings:{default_payment_method:null},address:{...address},
 shipping:null,tax_exempt:'none',tax:{provider:'stripe',automatic_tax:'supported',location:{country:'US',state:'KY',source:'billing_address'}},
 metadata:{businesscheck_workspace:'w',businesscheck_provision:'provision'}};
 objects['/v1/customers/cus_fixture']=customer;
 const fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.headers.Authorization,'Bearer '+key);assert.equal(opts.redirect,'manual');
  f.calls.push({method:opts.method,path:u.pathname});if(f.onRead)f.onRead(u.pathname,opts.method);
  if(opts.method==='POST'&&u.pathname==='/v1/checkout/sessions'){
   const p=new URLSearchParams(opts.body);f.posts.push(p);
   assert.equal(opts.headers['Idempotency-Key'],'businesscheck/ky-checkout/attempt');
   assert.equal(sql.prepare("SELECT state FROM checkout_attempts WHERE id='attempt'").get().state,'creating');
   assert.equal(sql.prepare("SELECT region FROM live_ky_checkout_admissions WHERE attempt_id='attempt'").get().region,'KY');
   const base=p.get('line_items[0][price]')==='price_business'?1900:4900,tax=base===1900?114:294;
   if(f.checkoutFailure==='transport')throw Error('Unknown Checkout response');
   if(f.checkoutFailure==='change_address')customer.address.line1='2 Example Street';
   return Response.json({object:'checkout.session',id:'cs_live_fixture',livemode:true,mode:'subscription',status:'open',payment_status:'unpaid',
    customer:'cus_fixture',client_reference_id:'attempt',metadata:{checkout_id:'attempt',workspace_id:'w',purpose:'subscription',tax_mode:mode},
    automatic_tax:{enabled:true,provider:'stripe',status:'complete',liability:{type:'self'}},adaptive_pricing:{enabled:false},billing_address_collection:'auto',shipping_address_collection:null,
    allow_promotion_codes:false,payment_method_collection:'always',payment_method_types:['card'],allowed_payment_method_types:['card'],subscription:null,invoice:null,payment_intent:null,currency:'usd',amount_subtotal:base,
    amount_total:base+tax,total_details:{amount_tax:f.checkoutFailure==='wrong_tax'?0:tax,amount_discount:0,amount_shipping:0},expires_at:Number(p.get('expires_at')),
    success_url:origin+'/account.html',cancel_url:origin+'/account.html',url:'https://checkout.stripe.com/c/pay/cs_live_fixture'});
  }
  if(opts.method==='POST'){
   f.posts.push(new URLSearchParams(opts.body));assert.equal(u.pathname,'/v1/customers');
   assert.equal(opts.headers['Idempotency-Key'],'businesscheck/ky-customer/provision');
   if(f.ambiguous)throw Error('Unknown provider response');
   assert.equal(sql.prepare("SELECT state FROM live_ky_customer_provisions WHERE workspace_id='w'").get().state,'creating');
   return Response.json(customer);
  }
  assert.equal(opts.method,'GET');assert.ok(objects[u.pathname],u.pathname);
  if(u.pathname.startsWith('/v1/customers/'))assert.deepEqual(u.searchParams.getAll('expand[]'),['tax']);
  return Response.json(objects[u.pathname]);
 };
 const request=(url=origin,cookie=token)=>new Request(url+'/api/future',{method:'POST',headers:{Origin:origin,Cookie:'__Host-bc_session='+cookie}});
 const args={env,request:request(),workspace:'w',plan:'business',billingAddress:address,confirmation:'VERIFY KENTUCKY BILLING ADDRESS',now,clock:()=>now,fetcher,privateDigestKey:digestKey};
 Object.assign(f,{env,args,customer,objects,request,provision:(patch={})=>prepareLiveKyCustomer({...args,id:'provision',...patch}),reserve:(patch={})=>reserveLiveKyTaxCheckout({...args,id:'attempt',...patch}),recheck:(patch={})=>recheckLiveKyTaxCheckout({...args,attemptId:'attempt',...patch}),
 count:table=>sql.prepare('SELECT COUNT(*) AS n FROM '+table).get().n});
 return f;
}
test('prepare exact fictional KY Customer with provider metadata and idempotency; no raw address in durable binding or response',async t=>{
 const f=fixture(t),r=await f.provision();
 assert.deepEqual(r,{candidateReady:true,paymentAllowed:false,reason:'customer_provision_verified'});
 const p=f.posts[0];assert.equal(p.get('tax[validate_location]'),'immediately');assert.equal(p.get('address[state]'),'KY');
 assert.equal(p.has('email'),false);assert.equal(p.has('payment_method'),false);
 assert.equal(f.sql.prepare('SELECT state FROM live_ky_customer_provisions').get().state,'ready');
 assert.equal(JSON.stringify(f.sql.prepare('SELECT * FROM live_ky_customer_provisions').get()).includes(address.line1),false);
 assert.equal((await f.provision()).candidateReady,false);assert.equal(f.posts.length,1);
});
test('wrong host/session/gate/owner, absent schema, marker or invalid state cannot create provider customer',async t=>{
 for(const kind of ['host','session','gate','owner','schema','marker','address','review','catalog']){
  const f=fixture(t,{marker:kind==='marker',proposal:kind!=='schema'});let patch={};
  if(kind==='host')patch.request=f.request('https://example.test');
  if(kind==='session')patch.request=f.request(origin,'b'.repeat(64));
  if(kind==='gate')f.env.LIVE_TAX_KY_PREPARATION_ENABLED='false';
  if(kind==='owner')patch.workspace='other-w';
  if(kind==='address')patch.billingAddress={...address,state:'IN'};
  if(kind==='review')f.env.LIVE_KY_TAX_REVIEW='{}';
  if(kind==='catalog')f.objects['/v1/prices/price_business'].tax_behavior='inclusive';
  assert.equal((await f.provision(patch)).candidateReady,false,kind);assert.equal(f.posts.length,0,kind);
 }
});
test('ambiguous provider customer operation remains blocked and cannot be retried with another ID',async t=>{
 const f=fixture(t);f.ambiguous=true;
 assert.equal((await f.provision()).reason,'provision_reconciliation_required');assert.equal(f.posts.length,1);
 assert.equal(f.sql.prepare('SELECT state FROM live_ky_customer_provisions').get().state,'uncertain');
 assert.equal((await f.provision({id:'other-provision'})).candidateReady,false);assert.equal(f.posts.length,1);
});
test('resolved verified customer permits atomic plan/mode/admission reservation for both plans; recheck does not grant payment',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t);assert.equal((await f.provision({plan})).candidateReady,true);
  const r=await f.reserve({plan});assert.equal(r.candidateReady,true);assert.equal(r.paymentAllowed,false);assert.equal(r.attemptId,'attempt');
  assert.equal(f.count('checkout_attempts'),1);assert.equal(f.count('checkout_tax_modes'),1);assert.equal(f.count('live_ky_checkout_admissions'),1);
  const row=f.sql.prepare('SELECT * FROM live_ky_checkout_admissions').get();
  assert.match(row.address_digest,/^[a-f0-9]{64}$/);assert.equal(row.region,'KY');assert.equal(JSON.stringify(row).includes(address.line1),false);
  assert.equal((await f.recheck()).candidateReady,true);assert.equal((await f.recheck()).paymentAllowed,false);
  assert.equal((await f.reserve({id:'other-attempt',plan})).candidateReady,false);
  assert.equal(f.count('checkout_attempts'),1);assert.equal(f.count('payment_ledger'),0);assert.equal(f.posts.length,1);
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('changed resolved provider address, owner, policy, expired receipt or revoked session refuse pre-POST recheck',async t=>{
 for(const kind of ['address','region','source','policy','expired','revoked','customer','owner','restriction']){
  const f=fixture(t);assert.equal((await f.provision()).candidateReady,true);assert.equal((await f.reserve()).candidateReady,true);let patch={};
  if(kind==='address')f.customer.address.line1='2 Example Street';
  if(kind==='region')f.customer.tax.location.state='IN';
  if(kind==='source')f.customer.tax.location.source='ip_address';
  if(kind==='policy')f.env.LIVE_KY_TAX_REVIEW=rawPolicy.replace('fictional-ky-1','fictional-ky-2');
  if(kind==='expired'){patch.now=now+301;patch.clock=()=>now+301;}
  if(kind==='revoked')f.sql.prepare("UPDATE account_sessions SET revoked_at=? WHERE token_hash=?").run(now,hash);
  if(kind==='customer')f.customer.metadata.businesscheck_workspace='other-w';
  if(kind==='owner')f.sql.exec("UPDATE memberships SET role='admin' WHERE workspace_id='w' AND account_id='owner'");
  if(kind==='restriction')f.sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at,ends_at) VALUES('block','owner','paid_cooldown','satisfaction_refund','other',?,?)").run(now,now+100);
  assert.equal((await f.recheck(patch)).candidateReady,false,kind);assert.equal(f.posts.length,1,kind);
 }
});
test('tax initial payment cannot bypass admission or substitute a different customer; correct receipt permits ledger application',async t=>{
 const f=fixture(t);await f.provision();await f.reserve();
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture',updated_at=? WHERE id='attempt'").run(now+1);
 const insert=(customer='cus_fixture',region='KY')=>f.sql.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
 VALUES('pi_fixture','evt_fixture','in_fixture','attempt',?,'sub_fixture','initial',1900,114,2014,'USD','US',?,'["standard_rated"]',NULL,?,?,?)`).run(customer,region,now+30*86400,now+2,now+2);
 assert.throws(()=>insert('cus_wrong'),/Kentucky admission/);assert.throws(()=>insert('cus_fixture','IN'),/Kentucky admission/);
 assert.equal(f.count('payment_ledger'),0);insert();assert.equal(f.count('payment_ledger'),1);assert.equal(f.sql.prepare('SELECT gross_minor FROM payment_ledger').get().gross_minor,2014);
 assert.throws(()=>f.sql.exec("UPDATE live_ky_checkout_admissions SET address_digest='ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'"),/immutable/);
});

test('revocation during provider POST holds customer provision for reconciliation; clock drift before POST creates nothing',async t=>{
 const f=fixture(t);
 f.onRead=(path,method)=>{if(method==='POST')f.sql.prepare("UPDATE account_sessions SET revoked_at=? WHERE token_hash=?").run(now,hash)};
 assert.equal((await f.provision()).candidateReady,false);assert.equal(f.posts.length,1);
 assert.equal(f.sql.prepare('SELECT state FROM live_ky_customer_provisions').get().state,'uncertain');
 const g=fixture(t);let current=now;
 g.onRead=(path,method)=>{if(path==='/v1/account'&&method==='GET')current=now+61;};
 assert.equal((await g.provision({clock:()=>current})).candidateReady,false);assert.equal(g.posts.length,0);assert.equal(g.count('live_ky_customer_provisions'),0);
});
test('proposal blocks a direct live tax payment without the extra receipt',async t=>{
 const f=fixture(t);
 f.sql.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES('bypass','w','owner','business','price_business',1900,'creating',?,?)").run(now,now);
 f.sql.exec("INSERT INTO checkout_tax_modes VALUES('bypass','live','stripe_automatic_exclusive')");
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_bypass',updated_at=? WHERE id='bypass'").run(now+1);
 assert.throws(()=>f.sql.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
 VALUES('pi_bypass','evt_bypass','in_bypass','bypass','cus_bypass','sub_bypass','initial',1900,114,2014,'USD','US','KY','["standard_rated"]',NULL,?,?,?)`).run(now+30*86400,now+2,now+2),/Kentucky admission/);
 assert.equal(f.count('payment_ledger'),0);
});

test('paid event address evidence binds frozen invoice and initial checkout to the exact reserved KY address; renewal does not need an unexpired initial receipt',async t=>{
 const {verifyKyPaidAddress}=await import('../server-preparation/stripe-live-tax-payment-reconciliation.js');
 const f=fixture(t);assert.equal((await f.provision()).candidateReady,true);assert.equal((await f.reserve()).candidateReady,true);
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture',updated_at=? WHERE id='attempt'").run(now+1);
 const a=f.sql.prepare("SELECT * FROM checkout_attempts WHERE id='attempt'").get();
 const invoice={object:'invoice',id:'in_fixture',livemode:true,customer:'cus_fixture',customer_address:{...address},customer_tax_exempt:'none',customer_shipping:null};
 const session={object:'checkout.session',id:'cs_live_fixture',livemode:true,invoice:invoice.id,customer:invoice.customer,customer_details:{address:{...address},tax_exempt:'none'}};
 const args={db:f.env.DB,attempt:a,invoice,session,providerAccount:account,privateDigestKey:digestKey};
 assert.equal(await verifyKyPaidAddress(args),true);
 assert.equal(await verifyKyPaidAddress({...args,session:null}),true);
 for(const patch of [
  {invoice:{...invoice,customer_address:{...address,line1:'2 Example Street'}}},
  {invoice:{...invoice,customer_address:{...address,state:'IN'}}},
  {invoice:{...invoice,customer:'cus_wrong'}},
  {invoice:{...invoice,customer_tax_exempt:'exempt'}},
  {invoice:{...invoice,customer_shipping:{address}}},
  {session:{...session,customer_details:{...session.customer_details,address:{...address,city:'Other'}}}},
  {session:{...session,invoice:'in_wrong'}},
  {attempt:{...a,workspace_id:'other-w'}},
  {providerAccount:'acct_wrong'},
  {privateDigestKey:new Uint8Array(32).fill(2)}
 ])assert.equal(await verifyKyPaidAddress({...args,...patch}),false);
 const g=fixture(t,{proposal:false});
 assert.equal(await verifyKyPaidAddress({...args,db:g.env.DB}),false);
 assert.equal(f.count('payment_ledger'),0);
});

async function heldRenewalFixture(t){
 const f=fixture(t);await f.provision();await f.reserve();
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture',updated_at=? WHERE id='attempt'").run(now+1);
 const renewal=now+30*86400,end=renewal+30*86400;
 f.sql.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
 VALUES('pi_fixture','evt_fixture','in_fixture','attempt','cus_fixture','sub_fixture','initial',1900,114,2014,'USD','US','KY','["standard_rated"]',NULL,?,?,?)`).run(renewal,now+2,now+2);
 const receipt={...f.sql.prepare('SELECT * FROM live_ky_checkout_admissions').get(),provision_id:'provision',provider_subscription_id:'sub_fixture',provider_price_id:'price_business',plan_key:'business',amount_minor:1900,period_end:renewal};
 const tax={type:'tax_rate_details',tax_behavior:'exclusive',taxability_reason:'standard_rated',tax_rate_details:{tax_rate:'txr_fixture'},amount:114,taxable_amount:1900};
 const invoice={object:'invoice',id:'in_renewal',livemode:true,customer:'cus_fixture',parent:{type:'subscription_details',subscription_details:{subscription:'sub_fixture'}},billing_reason:'subscription_cycle',status:'draft',
  auto_advance:false,collection_method:'charge_automatically',attempted:false,attempt_count:0,amount_paid:0,currency:'usd',customer_tax_exempt:'none',customer_shipping:null,customer_address:{...address},shipping_cost:null,
  amount_shipping:0,starting_balance:0,ending_balance:0,pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,default_tax_rates:[],total_discount_amounts:[],total_pretax_credit_amounts:[],
  automatic_tax:{provider:'stripe',enabled:true,status:'complete',liability:{type:'self'}},subtotal:1900,subtotal_excluding_tax:1900,total_excluding_tax:1900,total:2014,amount_due:2014,amount_remaining:2014,total_taxes:[tax],
  status_transitions:{finalized_at:null,paid_at:null,marked_uncollectible_at:null,voided_at:null},
  lines:{has_more:false,data:[{quantity:1,amount:1900,pricing:{price_details:{price:'price_business'}},parent:{type:'subscription_item_details',subscription_item_details:{subscription:'sub_fixture',subscription_item:'si_fixture',proration:false}},period:{start:renewal,end},taxes:[{...tax}],discount_amounts:[],pretax_credit_amounts:[]}]}};
 const subscription={object:'subscription',id:'sub_fixture',livemode:true,customer:'cus_fixture',status:'active',collection_method:'charge_automatically',pause_collection:{behavior:'keep_as_draft',resumes_at:null},cancel_at_period_end:false,cancel_at:null,ended_at:null,
  automatic_tax:{enabled:true,liability:{type:'self'}},default_tax_rates:[],metadata:{checkout_id:'attempt',workspace_id:'w',purpose:'subscription',tax_mode:mode},latest_invoice:invoice.id,
  items:{has_more:false,data:[{id:'si_fixture',quantity:1,price:f.objects['/v1/prices/price_business'],current_period_start:renewal,current_period_end:end}]}};
 const args={receipt,customer:f.customer,subscription,invoice,privateDigestKey:digestKey,now:renewal+1,phase:'draft'};
 return {f,renewal,end,receipt,invoice,subscription,args};
}
test('Kentucky pre-charge renewal guard requires the provider hold, current exact customer and frozen invoice addresses, reviewed amounts and zero payment attempts',async t=>{
 const {verifyHeldKyRenewalSnapshot,inspectHeldKyRenewal}=await import('../server-preparation/stripe-live-ky-renewal-guard.js');
 const {f,renewal,end,receipt,invoice,subscription,args}=await heldRenewalFixture(t);
 const result=await verifyHeldKyRenewalSnapshot(args);
 assert.deepEqual(result,{candidateReady:true,paymentAllowed:false,reason:'verified_held_draft',baseMinor:1900,taxMinor:114,grossMinor:2014,currency:'USD',periodStart:renewal,periodEnd:end});
 const open={...invoice,status:'open',status_transitions:{...invoice.status_transitions,finalized_at:renewal+1}};
 assert.equal((await verifyHeldKyRenewalSnapshot({...args,invoice:open,phase:'open'})).candidateReady,true);
 for(const patch of [
  {subscription:{...subscription,pause_collection:null}},
  {subscription:{...subscription,pause_collection:{behavior:'keep_as_draft',resumes_at:renewal+99}}},
  {subscription:{...subscription,cancel_at_period_end:true}},
  {subscription:{...subscription,latest_invoice:'in_wrong'}},
  {customer:{...f.customer,address:{...address,state:'IN'}}},
  {customer:{...f.customer,address:{...address,line1:'2 Example Street'}}},
  {customer:{...f.customer,tax:{...f.customer.tax,automatic_tax:'not_collecting'}}},
  {invoice:{...invoice,customer_address:{...address,state:'IN'}}},
  {invoice:{...invoice,customer_address:{...address,line1:'2 Example Street'}}},
  {invoice:{...invoice,auto_advance:true}},
  {invoice:{...invoice,attempt_count:1}},
  {invoice:{...invoice,amount_paid:1}},
  {invoice:{...invoice,amount_due:1900}},
  {invoice:{...invoice,total:1900}},
  {invoice:{...invoice,total_taxes:[]}},
  {invoice:{...invoice,customer_tax_exempt:'exempt'}},
  {invoice:{...invoice,status:'paid'}},
  {invoice:{...invoice,status:'open'},phase:'open'},
  {receipt:{...receipt,period_end:renewal-86400}},
  {privateDigestKey:new Uint8Array(32).fill(2)}
 ]) assert.equal((await verifyHeldKyRenewalSnapshot({...args,...patch})).candidateReady,false,JSON.stringify(Object.keys(patch)));
 // Full internal adapter uses durable ownership and reviewed scope, not
 // caller-supplied billing identities. Its provider reads remain GET-only.
 f.env.LIVE_KY_RENEWAL_REHEARSAL_ENABLED='true';f.env.LIVE_KY_ADDRESS_DIGEST_KEY='01'.repeat(32);
 f.env.LIVE_KY_TAX_REVIEW=JSON.stringify({...JSON.parse(rawPolicy),reviewedAt:renewal-1,expiresAt:renewal+86400});
 f.objects['/v1/subscriptions/sub_fixture']=subscription;f.objects['/v1/invoices/in_renewal']=invoice;
 const req={env:f.env,request:f.request(),subscriptionId:'sub_fixture',invoiceId:'in_renewal',phase:'draft',now:renewal+1,fetcher:f.args.fetcher};
 assert.equal((await inspectHeldKyRenewal(req)).candidateReady,true);
 const openInvoice={...open,default_source:null,default_payment_method:null};
 f.objects['/v1/invoices/in_renewal']=openInvoice;
 subscription.default_source=null;subscription.default_payment_method='pm_fixture';
 f.objects['/v1/invoice_payments']={object:'list',url:'/v1/invoice_payments',has_more:false,data:[{object:'invoice_payment',id:'inpay_fixture',livemode:true,invoice:'in_renewal',is_default:true,
  amount_requested:2014,amount_paid:null,currency:'usd',status:'open',status_transitions:{paid_at:null,canceled_at:null},payment:{type:'payment_intent',payment_intent:'pi_renewal'}}]};
 f.objects['/v1/payment_intents/pi_renewal']={object:'payment_intent',id:'pi_renewal',livemode:true,customer:'cus_fixture',currency:'usd',amount:2014,amount_received:0,amount_capturable:0,
  latest_charge:null,capture_method:'automatic',confirmation_method:'automatic',payment_method_types:['card'],status:'requires_payment_method',payment_method:null};
 f.objects['/v1/payment_methods/pm_fixture']={object:'payment_method',id:'pm_fixture',livemode:true,customer:'cus_fixture',type:'card'};
 const proof=await inspectHeldKyRenewal({...req,phase:'open'});assert.equal(proof.invoicePaymentVerified,true);assert.equal(proof.paymentAllowed,false);
 f.objects['/v1/payment_intents/pi_renewal'].status='processing';assert.equal((await inspectHeldKyRenewal({...req,phase:'open'})).candidateReady,false);
 f.objects['/v1/payment_intents/pi_renewal'].status='requires_payment_method';
 const reads=f.calls.length;
 assert.equal((await inspectHeldKyRenewal({...req,subscriptionId:'sub_wrong'})).candidateReady,false);assert.equal(f.calls.length,reads);
 f.sql.exec("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('staff-review','w','pi_fixture','billing_error')");
 assert.equal((await inspectHeldKyRenewal({...req,phase:'open'})).candidateReady,false);assert.equal(f.calls.length,reads);
 f.sql.exec("UPDATE refund_reviews SET status='declined' WHERE id='staff-review'");
 f.env.LIVE_KY_TAX_REVIEW='{}';assert.equal((await inspectHeldKyRenewal(req)).candidateReady,false);assert.equal(f.calls.length,reads);
 assert.equal(f.count('payment_ledger'),1);assert.equal(f.posts.length,1);
 // Proposal stays separate from production migrations. Exercise exact
 // durable ownership and its irreversible execution phases on disposable DB.
 f.sql.exec(readFileSync(new URL('../server-preparation/stripe-live-ky-renewal-release-proposal.sql',import.meta.url),'utf8'));
 const reserve=f.sql.prepare(`INSERT INTO live_ky_renewal_releases(invoice_id,subscription_id,attempt_id,previous_end,period_end,base_minor,tax_minor,gross_minor,state,reserved_at,updated_at)
 VALUES(?,?,?,?,?,1900,114,2014,'reserved',?,?)`);
 assert.throws(()=>reserve.run('in_wrong','sub_other','attempt',renewal,end,renewal+1,renewal+1));
 reserve.run('in_renewal','sub_fixture','attempt',renewal,end,renewal+1,renewal+1);
 assert.throws(()=>reserve.run('in_other','sub_fixture','attempt',renewal,end,renewal+1,renewal+1));
 assert.throws(()=>f.sql.exec("UPDATE live_ky_renewal_releases SET state='charging',invoice_payment_id='inpay_fixture',payment_id='pi_renewal'"));
 f.sql.exec("UPDATE live_ky_renewal_releases SET state='finalizing'");
 assert.throws(()=>f.sql.exec("UPDATE live_ky_renewal_releases SET gross_minor=2015,tax_minor=115"));
 f.sql.exec("UPDATE live_ky_renewal_releases SET state='finalized',invoice_payment_id='inpay_fixture',payment_id='pi_renewal'");
 f.sql.exec("UPDATE live_ky_renewal_releases SET state='charging'");
 f.sql.exec("UPDATE live_ky_renewal_releases SET state='uncertain'");
 assert.throws(()=>f.sql.exec("UPDATE live_ky_renewal_releases SET state='charging'"));
 assert.throws(()=>f.sql.exec("DELETE FROM live_ky_renewal_releases"));
 assert.equal(f.count('payment_ledger'),1);assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('renewal release rechecks eligibility at each provider-write boundary and retains ambiguous outcomes after a later change',async t=>{
 const f=fixture(t);await f.provision();await f.reserve();
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture',updated_at=? WHERE id='attempt'").run(now+1);
 const renewal=now+30*86400,end=renewal+30*86400;
 f.sql.prepare(`INSERT INTO subscription_tax_payments(payment_id,event_id,invoice_id,attempt_id,customer_id,subscription_id,kind,base_minor,tax_minor,gross_minor,currency,country,region,reason_codes,previous_end,period_end,paid_at,recorded_at)
 VALUES('pi_fixture','evt_fixture','in_fixture','attempt','cus_fixture','sub_fixture','initial',1900,114,2014,'USD','US','KY','["standard_rated"]',NULL,?,?,?)`).run(renewal,now+2,now+2);
 f.sql.exec(readFileSync(new URL('../server-preparation/stripe-live-ky-renewal-release-proposal.sql',import.meta.url),'utf8'));
 const reserve=f.sql.prepare(`INSERT INTO live_ky_renewal_releases(invoice_id,subscription_id,attempt_id,previous_end,period_end,base_minor,tax_minor,gross_minor,state,reserved_at,updated_at)
 VALUES('in_renewal','sub_fixture','attempt',?,?,1900,114,2014,'reserved',?,?)`);
 assert.throws(()=>reserve.run(renewal,renewal+90*86400,renewal+1,renewal+1));
 reserve.run(renewal,end,renewal+1,renewal+1);
 const state=()=>f.sql.prepare('SELECT state FROM live_ky_renewal_releases').get().state;
 const advance=(next,at=renewal+3)=>f.sql.prepare('UPDATE live_ky_renewal_releases SET state=?,updated_at=?').run(next,at);
 // Each change occurs after the original reservation. Exercise the same set
 // before finalizing and before charging, without any network/provider calls.
 const changed=[
  () => f.sql.exec("UPDATE memberships SET role='admin' WHERE workspace_id='w' AND account_id='owner'"),
  () => f.sql.exec("UPDATE billing_accounts SET status='cancelled' WHERE workspace_id='w'"),
  () => f.sql.prepare("UPDATE billing_accounts SET period_end=? WHERE workspace_id='w'").run(end),
  () => f.sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at,ends_at) VALUES('block','owner','paid_cooldown','satisfaction_refund','other',?,?)").run(renewal+2,renewal+100),
  () => f.sql.prepare("INSERT INTO customer_refund_requests(review_id,workspace_id,account_id,payment_id,category,requested_at) VALUES('refund','w','owner','pi_fixture','billing_error',?)").run(renewal+2),
  () => f.sql.exec("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category,status) VALUES('staff-review','w','pi_fixture','billing_error','approved')")
 ];
 for(const [prior,next] of [['reserved','finalizing'],['finalized','charging']]){
  if(prior==='finalized'){
   advance('finalizing',renewal+2);
   f.sql.exec("UPDATE live_ky_renewal_releases SET state='finalized',invoice_payment_id='inpay_fixture',payment_id='pi_renewal'");
  }
  for(const change of changed){
   f.sql.exec('SAVEPOINT change');
   try{change();assert.throws(()=>advance(next),/renewal release eligibility changed/);assert.equal(state(),prior);}
   finally{f.sql.exec('ROLLBACK TO change; RELEASE change');}
  }
  assert.throws(()=>advance(next,renewal+604801),/renewal release eligibility changed/);assert.equal(state(),prior);
 }
 advance('charging');
 // A provider write might already have happened. Preserve reconciliation
 // state even if an administrative refund review arrives after that boundary.
 changed.at(-1)();advance('uncertain',renewal+4);assert.equal(state(),'uncertain');
 assert.throws(()=>advance('charging',renewal+5),/transition refused/);
 assert.equal(f.count('payment_ledger'),1);assert.equal(f.posts.length,1);
 assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(),[]);
});

function releaseFixture(f){
 if(f.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='live_ky_checkout_admissions'").get()){
  for(const file of ['stripe-live-ky-renewal-release-proposal.sql','stripe-live-tax-refund-completion-proposal.sql','stripe-live-ky-refund-release-proposal.sql'])f.sql.exec(readFileSync(new URL('../server-preparation/'+file,import.meta.url),'utf8'));
 }
 Object.assign(f.env,{
  LIVE_CHECKOUT_ENABLED:'true',LIVE_BILLING_PREFLIGHT_ENABLED:'true',LIVE_KY_CHECKOUT_ENABLED:'true',LIVE_KY_RENEWAL_HOLD_ENABLED:'true',
  LIVE_KY_INITIAL_HOLD_RECOVERY_READY:'true',LIVE_KY_RENEWAL_RELEASE_READY:'true',LIVE_KY_TAX_REFUND_READY:'true',LIVE_KY_RELEASE_MONITOR_READY:'true',
  LIVE_KY_OPERATOR_API_ENABLED:'true',LIVE_KY_OPERATOR_API_ACCOUNTS:'["other"]',LIVE_KY_RENEWAL_REHEARSAL_ENABLED:'true',LIVE_KY_RENEWAL_EXECUTION_ENABLED:'true',LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS:'["other"]',
  LIVE_KY_REFUND_EXECUTION_ENABLED:'true',LIVE_KY_REFUND_RELEASE_READY:'true',LIVE_KY_REFUND_EXECUTION_OPERATORS:'["other"]',LIVE_TAX_REFUND_COMPLETION_ENABLED:'true',LIVE_TAX_REFUND_OBSERVATION_ENABLED:'true',LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true',LIVE_TAX_REFUND_OPERATOR_ACCOUNTS:'["other"]',LIVE_KY_RELEASE_MONITOR_ENABLED:'true',LIVE_KY_HOLD_MONITOR_ENABLED:'true',LIVE_KY_MONITOR_OPERATOR_ACCOUNTS:'["other"]',
  LIVE_TAX_RECONCILIATION_ENABLED:'true',LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED:'true',LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED:'true',
  LIVE_KY_ADDRESS_DIGEST_KEY:'01'.repeat(32),LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_fictional',
  LIVE_REFUND_RESERVE_VERIFIED:'true',LIVE_REFUND_EXECUTION_READY:'true',LIVE_REFUND_EXECUTION_ENABLED:'true',LIVE_REFUND_ADMIN_ENABLED:'true',LIVE_REFUND_REQUESTS_ENABLED:'true',
  LIVE_REFUND_ADMIN_ACCOUNTS:'["other"]',LIVE_PORTAL_ENABLED:'true',STRIPE_LIVE_PORTAL_CONFIGURATION:'bpc_fixture',
  CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":5,"business_plus":20}',
  PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',
  OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture_client',OIDC_CLIENT_SECRET:'fixture_secret',
  REGISTRATION_RATE_SECRET:'f'.repeat(32)
 });
 const args={...f.args,confirmation:'START PAID SUBSCRIPTION',provisionId:'provision',attemptId:'attempt'};
 return patch=>createLiveKyTaxCheckout({...args,...patch});
}
async function executionFixture(t){
 const {f,renewal,invoice,subscription}=await heldRenewalFixture(t);releaseFixture(f);
 const operatorToken='b'.repeat(64),operatorHash=createHash('sha256').update(operatorToken).digest('hex');
 f.sql.prepare("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'other',?,?)").run(operatorHash,renewal-10,renewal+3600);
 Object.assign(f.env,{LIVE_KY_RENEWAL_REHEARSAL_ENABLED:'true',LIVE_KY_RENEWAL_EXECUTION_ENABLED:'true',LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS:'["other"]',
  LIVE_KY_TAX_REVIEW:JSON.stringify({...JSON.parse(rawPolicy),reviewedAt:renewal-1,expiresAt:renewal+86400})});
 f.objects['/v1/subscriptions/sub_fixture']=subscription;f.objects['/v1/invoices/in_renewal']=invoice;
 subscription.default_source=null;subscription.default_payment_method='pm_fixture';
 f.objects['/v1/invoice_payments']={object:'list',url:'/v1/invoice_payments',has_more:false,data:[{object:'invoice_payment',id:'inpay_fixture',livemode:true,invoice:'in_renewal',is_default:true,
  amount_requested:2014,amount_paid:null,currency:'usd',status:'open',status_transitions:{paid_at:null,canceled_at:null},payment:{type:'payment_intent',payment_intent:'pi_renewal'}}]};
 f.objects['/v1/payment_intents/pi_renewal']={object:'payment_intent',id:'pi_renewal',livemode:true,customer:'cus_fixture',currency:'usd',amount:2014,amount_received:0,amount_capturable:0,
  latest_charge:null,capture_method:'automatic',confirmation_method:'automatic',payment_method_types:['card'],status:'requires_payment_method',payment_method:null};
 f.objects['/v1/payment_methods/pm_fixture']={object:'payment_method',id:'pm_fixture',livemode:true,customer:'cus_fixture',type:'card'};
 const posts=[],state=()=>f.sql.prepare('SELECT state FROM live_ky_renewal_releases').get()?.state;
 const fetcher=async(url,options)=>{
  if(options.method==='GET')return f.args.fetcher(url,options);
  const action=new URL(url).pathname.split('/').at(-1);assert.equal(url,'https://api.stripe.com/v1/invoices/in_renewal/'+action);
  assert.equal(options.headers['Idempotency-Key'],'businesscheck/ky-renewal/'+action+'/in_renewal');assert.equal(options.headers.Authorization,'Bearer '+key);posts.push(action);
  const params=Object.fromEntries(new URLSearchParams(options.body));
  if(action==='finalize'){
   assert.equal(state(),'finalizing');assert.deepEqual(params,{auto_advance:'false'});
   if(f.failFinalize)throw Error('ambiguous finalize');
   Object.assign(invoice,{status:'open',default_source:null,default_payment_method:null,status_transitions:{...invoice.status_transitions,finalized_at:renewal+1}});
  }else{
   assert.equal(action,'pay');assert.equal(state(),'charging');assert.deepEqual(params,{payment_method:'pm_fixture',off_session:'true',forgive:'false',paid_out_of_band:'false'});
   if(f.failCharge)throw Error('ambiguous charge');
   Object.assign(invoice,{status:'paid',amount_paid:2014,amount_remaining:0});
  }
  return Response.json(invoice);
 };
 const {executeHeldKyRenewal}=await import('../server-preparation/stripe-live-ky-renewal-release.js');
 const run=(phase,patch={})=>executeHeldKyRenewal({env:f.env,request:f.request(origin,operatorToken),subscriptionId:'sub_fixture',invoiceId:'in_renewal',phase,
  confirmation:phase==='finalize'?'FINALIZE HELD RENEWAL':'CHARGE HELD RENEWAL',clock:()=>renewal+1,fetcher,...patch});
 return {f,posts,state,run,renewal};
}
test('privileged two-step renewal execution claims and audits once before each fictional Stripe request, never grants paid access',async t=>{
 const {f,posts,state,run,renewal}=await executionFixture(t);
 assert.equal((await run('charge')).advanced,false);assert.deepEqual(posts,[]);
 f.env.LIVE_KY_RENEWAL_EXECUTION_ENABLED='false';assert.equal((await run('finalize')).advanced,false);f.env.LIVE_KY_RENEWAL_EXECUTION_ENABLED='true';
 assert.equal((await run('finalize',{request:f.request()})).advanced,false);assert.equal((await run('finalize',{confirmation:'bad'})).advanced,false);assert.deepEqual(posts,[]);
 f.env.LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS='["owner","other"]';
 f.sql.prepare("UPDATE account_sessions SET expires_at=? WHERE account_id='owner'").run(renewal+3600);
 assert.equal((await run('finalize',{request:f.request()})).advanced,false);assert.deepEqual(posts,[]);
 assert.deepEqual(await run('finalize'),{advanced:true,paymentConfirmed:false,reason:'finalized_held_invoice'});assert.equal(state(),'finalized');
 assert.equal((await run('finalize')).advanced,false);assert.deepEqual(posts,['finalize']);
 f.sql.exec("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('new-review','w','pi_fixture','billing_error')");
 assert.equal((await run('charge')).advanced,false);assert.deepEqual(posts,['finalize']);assert.equal(state(),'finalized');
 f.sql.exec("UPDATE refund_reviews SET status='declined' WHERE id='new-review'");
 assert.deepEqual(await run('charge'),{advanced:true,paymentConfirmed:false,reason:'submitted_awaiting_signed_reconciliation'});assert.equal(state(),'submitted');
 assert.equal((await run('charge')).advanced,false);assert.deepEqual(posts,['finalize','pay']);
 assert.deepEqual(f.sql.prepare("SELECT actor_id,reason_code FROM admin_audit WHERE action='reserve_ky_renewal' ORDER BY reason_code").all().map(r=>({...r})),[{actor_id:'other',reason_code:'charge'},{actor_id:'other',reason_code:'finalize'}]);
 assert.equal(f.count('payment_ledger'),1);assert.equal(f.sql.prepare('SELECT period_end FROM billing_accounts').get().period_end,renewal);
});
test('concurrent privileged actions can claim each provider write at most once',async t=>{
 const {posts,state,run}=await executionFixture(t);
 const finalizations=await Promise.all([run('finalize'),run('finalize')]);
 assert.equal(finalizations.filter(r=>r.advanced).length,1);assert.deepEqual(posts,['finalize']);assert.equal(state(),'finalized');
 const payments=await Promise.all([run('charge'),run('charge')]);
 assert.equal(payments.filter(r=>r.advanced).length,1);assert.deepEqual(posts,['finalize','pay']);assert.equal(state(),'submitted');
});
test('ambiguous provider response cannot be replayed, even with repeated operator confirmation',async t=>{
 for(const phase of ['finalize','charge']){
  const {f,posts,state,run}=await executionFixture(t);
  if(phase==='finalize')f.failFinalize=true;else{assert.equal((await run('finalize')).advanced,true);f.failCharge=true;}
  assert.deepEqual(await run(phase),{advanced:false,paymentConfirmed:false,reason:'renewal_reconciliation_required'});assert.equal(state(),'uncertain');
  const count=posts.length;assert.equal((await run(phase)).advanced,false);assert.equal(posts.length,count);assert.equal(f.count('payment_ledger'),1);
 }
});
test('post-claim renewal rechecks reject changed address, payment method, local review and revoked operator without provider writes',async t=>{
 for(const scenario of ['draft address','open address','card change','local review','revoked operator']){
  const {f,posts,state,run}=await executionFixture(t);
  const phase=scenario==='draft address'?'finalize':'charge';
  if(phase==='charge')assert.equal((await run('finalize')).advanced,true);
  const batch=f.env.DB.batch.bind(f.env.DB);
  f.env.DB.batch=async stmts=>{
   const result=await batch(stmts);
   const claimed=state()===(phase==='finalize'?'finalizing':'charging');
   if(claimed){
    if(scenario.includes('address'))f.customer.address.line1='2 Example Street';
    if(scenario==='card change'){
     f.objects['/v1/subscriptions/sub_fixture'].default_payment_method='pm_other';
     f.objects['/v1/payment_methods/pm_other']={object:'payment_method',id:'pm_other',livemode:true,customer:'cus_fixture',type:'card'};
    }
    if(scenario==='local review')f.sql.exec("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('late-review','w','pi_fixture','billing_error')");
    if(scenario==='revoked operator')f.sql.exec("UPDATE account_sessions SET revoked_at=1800000000 WHERE account_id='other'");
   }
   return result;
  };
  const before=posts.length;
  assert.deepEqual(await run(phase),{advanced:false,paymentConfirmed:false,reason:'renewal_reconciliation_required'},scenario);
  assert.equal(state(),'uncertain',scenario);
  assert.equal(posts.length,before,scenario);
  assert.equal((await run(phase)).advanced,false,scenario);
  assert.equal(posts.length,before,scenario);
 }
});
test('gated KY Checkout creation uses durable verified saved Customer, no editable consumption address, tax-inclusive provider total and exact hosted URL',async t=>{
 for(const plan of ['business','business_plus']){
  const f=fixture(t),create=releaseFixture(f);
  const r=await create({plan});assert.deepEqual(r,{created:true,url:'https://checkout.stripe.com/c/pay/cs_live_fixture'});
  assert.equal(f.posts.length,2);const p=f.posts[1];
  assert.equal(p.get('customer'),'cus_fixture');assert.equal(p.get('automatic_tax[enabled]'),'true');
  for(const k of ['address','name','shipping'])assert.equal(p.get('customer_update['+k+']'),'never');
  assert.equal(p.get('allowed_payment_method_types[0]'),'card');assert.equal(p.get('billing_address_collection'),'auto');
  assert.equal(p.get('line_items[0][price]'),plan==='business'?'price_business':'price_pro');
  assert.equal(f.sql.prepare("SELECT state FROM checkout_attempts").get().state,'open');
  assert.equal(f.count('payment_ledger'),0);assert.equal((await create({plan,attemptId:'second'})).created,false);assert.equal(f.posts.length,2);
 }
});
test('KY Checkout cannot open before release flags or with ambiguous provider response or changed saved address',async t=>{
 for(const flag of ['LIVE_KY_RENEWAL_RELEASE_READY','LIVE_KY_INITIAL_HOLD_RECOVERY_READY','LIVE_KY_TAX_REFUND_READY','LIVE_KY_RELEASE_MONITOR_READY','LIVE_KY_CHECKOUT_ENABLED','LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED','LIVE_KY_REFUND_EXECUTION_ENABLED','LIVE_KY_OPERATOR_API_ENABLED','LIVE_KY_RELEASE_MONITOR_ENABLED','LIVE_KY_HOLD_MONITOR_ENABLED','LIVE_TAX_REFUND_COMPLETION_ENABLED']){
  const f=fixture(t),create=releaseFixture(f);f.env[flag]='false';
  assert.equal((await create()).created,false,flag);assert.equal(f.posts.length,0,flag);
 }
 for(const kind of ['transport','wrong_tax','change_address']){
  const f=fixture(t),create=releaseFixture(f);f.checkoutFailure=kind;
  const r=await create();assert.equal(r.created,false,kind);assert.equal(r.reason,'reconciliation_required',kind);
  assert.equal(f.sql.prepare("SELECT state FROM checkout_attempts").get().state,'uncertain');
  assert.equal(f.count('payment_ledger'),0);assert.equal(f.posts.length,2);
  assert.equal((await create({attemptId:'second'})).created,false);assert.equal(f.posts.length,2);
 }
});

test('real Checkout route refuses the KY release when any new operational gate is off, without contacting Stripe',async t=>{
 const {onRequestPost}=await import('../functions/api/checkout-live.js');
 const f=fixture(t);releaseFixture(f);
 t.mock.method(globalThis,'fetch',()=>assert.fail('provider operation before review'));
 f.env.LIVE_KY_RENEWAL_RELEASE_READY='false';
 const r=await onRequestPost({env:f.env,request:new Request(origin+'/api/checkout-live',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+token},
  body:JSON.stringify({workspace:'w',plan:'business',confirmation:'START PAID SUBSCRIPTION',billingAddress:address})})});
 assert.equal(r.status,503);assert.equal(f.count('checkout_attempts'),0);assert.equal(f.count('live_ky_customer_provisions'),0);
});

test('membership choices are read-only and gated by current KY review, schema and provision ownership/status',async t=>{
 const {liveCheckoutContext,availableLiveCheckoutPlans}=await import('../server-preparation/live-checkout-context.js');
 for(const kind of ['ready','missing_schema','missing_renewal_schema','missing_refund_schema','missing_operator','expired_review','missing_gate','pending_checkout']){
  const f=fixture(t,{proposal:kind!=='missing_schema'});releaseFixture(f);
  if(kind==='expired_review')f.env.LIVE_KY_TAX_REVIEW=rawPolicy.replace('"expiresAt":1800086400','"expiresAt":1799999999');
  if(kind==='missing_gate')f.env.LIVE_KY_RENEWAL_RELEASE_READY='false';
  if(kind==='missing_renewal_schema')f.sql.exec('DROP TABLE live_ky_renewal_releases');
  if(kind==='missing_refund_schema')f.sql.exec('DROP TABLE live_ky_refund_releases');
  if(kind==='missing_operator')f.env.LIVE_KY_REFUND_EXECUTION_OPERATORS='["unrelated"]';
  if(kind==='pending_checkout'){
   f.env.LIVE_CHECKOUT_ENABLED='false';
   assert.equal((await f.provision()).candidateReady,true);
   assert.equal((await f.reserve()).candidateReady,true);
   f.env.LIVE_CHECKOUT_ENABLED='true';
  }
  const cfg=await liveCheckoutContext(f.env,f.request(),{taxMode:mode,now});
  if(['missing_schema','missing_renewal_schema','missing_refund_schema','missing_operator','expired_review','missing_gate'].includes(kind)){assert.equal(cfg,null,kind);assert.equal(f.posts.length,0);continue;}
  assert.ok(cfg,kind);
  const choices=await availableLiveCheckoutPlans(cfg,{account:'owner',workspace:'w',now});
  assert.deepEqual(choices.map(p=>p.plan),kind==='ready'?['business','business_plus']:[],kind);
  assert.equal(f.posts.length,kind==='ready'?0:1);
 }
 const noTax=fixture(t);releaseFixture(noTax);noTax.env.LIVE_TAX_MODE='reviewed_no_collection';
 assert.equal(await liveCheckoutContext(noTax.env,noTax.request(),{taxMode:'reviewed_no_collection',now}),null);
 const uncertain=fixture(t);uncertain.ambiguous=true;assert.equal((await uncertain.provision()).candidateReady,false);releaseFixture(uncertain);
 const cfg=await liveCheckoutContext(uncertain.env,uncertain.request(),{taxMode:mode,now});
 assert.deepEqual(await availableLiveCheckoutPlans(cfg,{account:'owner',workspace:'w',now}),[]);
 assert.equal(uncertain.posts.length,1);
});

test('read-only hold monitor flags paid Checkout without hold, missed settlement, ambiguous provider and cursor boundary',async t=>{
 const {inspectKyRenewalHolds}=await import('../server-preparation/stripe-live-ky-hold-monitor.js');
 const f=fixture(t);await f.provision();await f.reserve();
 f.sql.prepare("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture' WHERE id='attempt'").run();
 Object.assign(f.env,{LIVE_KY_HOLD_MONITOR_REHEARSAL_ENABLED:'true',LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_fictional'});
 const metadata={checkout_id:'attempt',workspace_id:'w',purpose:'subscription',tax_mode:mode};
 const session={object:'checkout.session',id:'cs_live_fixture',livemode:true,mode:'subscription',status:'open',payment_status:'unpaid',client_reference_id:'attempt',
  customer:'cus_fixture',subscription:null,invoice:null,metadata,automatic_tax:{enabled:true}};
 f.objects['/v1/checkout/sessions/cs_live_fixture']=session;
 const req={env:f.env,request:f.request(),fetcher:f.args.fetcher};
 assert.deepEqual(await inspectKyRenewalHolds(req),{monitorComplete:true,hasMore:false,nextCursor:null,checked:1,issues:[],paymentAllowed:false});
 session.status='complete';session.payment_status='paid';session.subscription='sub_fixture';session.invoice='in_fixture';
 const sub={object:'subscription',id:'sub_fixture',livemode:true,customer:'cus_fixture',status:'active',collection_method:'charge_automatically',pause_collection:null,metadata};
 f.objects['/v1/subscriptions/sub_fixture']=sub;
 assert.deepEqual((await inspectKyRenewalHolds(req)).issues,[{attemptId:'attempt',reason:'renewal_hold_missing'}]);
 sub.pause_collection={behavior:'keep_as_draft',resumes_at:null};
 assert.deepEqual((await inspectKyRenewalHolds(req)).issues,[{attemptId:'attempt',reason:'paid_checkout_reconciliation_required'}]);
 sub.customer='cus_wrong';
 assert.deepEqual((await inspectKyRenewalHolds(req)).issues,[{attemptId:'attempt',reason:'subscription_identity_review'}]);
 sub.customer='cus_fixture';
 f.sql.exec("UPDATE checkout_attempts SET state='uncertain' WHERE id='attempt'");
 assert.deepEqual((await inspectKyRenewalHolds(req)).issues,[{attemptId:'attempt',reason:'checkout_recovery_required'}]);
 assert.equal((await inspectKyRenewalHolds({...req,cursor:'attempt'})).checked,0);
 f.env.LIVE_KY_HOLD_MONITOR_REHEARSAL_ENABLED='false';assert.equal((await inspectKyRenewalHolds(req)).monitorComplete,false);
 const operator={...req,operation:'operator',limit:10};
 assert.equal((await inspectKyRenewalHolds(operator)).monitorComplete,false);
 Object.assign(f.env,{LIVE_KY_OPERATOR_API_ENABLED:'true',LIVE_KY_RELEASE_MONITOR_ENABLED:'true',LIVE_KY_HOLD_MONITOR_ENABLED:'true',LIVE_CHECKOUT_ENABLED:'true',PUBLIC_REGISTRATION_ENABLED:'true'});
 assert.deepEqual((await inspectKyRenewalHolds(operator)).issues,[{attemptId:'attempt',reason:'checkout_recovery_required'}]);
 assert.equal((await inspectKyRenewalHolds({...operator,limit:11})).monitorComplete,false);
 assert.equal((await inspectKyRenewalHolds({...operator,operation:'unknown'})).monitorComplete,false);
 f.env.LIVE_CHECKOUT_ENABLED='false';f.env.PUBLIC_REGISTRATION_ENABLED='false';
 assert.equal((await inspectKyRenewalHolds(operator)).checked,1);
 f.env.LIVE_KY_HOLD_MONITOR_ENABLED='false';assert.equal((await inspectKyRenewalHolds(operator)).monitorComplete,false);
 assert.equal(f.posts.length,1);assert.equal(f.count('payment_ledger'),0);
});

test('bounded release monitor reports stalled and submitted renewals without any provider or ledger write',async t=>{
 const {inspectKyCommercialReleases}=await import('../server-preparation/stripe-live-ky-release-monitor.js');
 const {f,posts,run,renewal}=await executionFixture(t);
 const inspect=(time=renewal+1,cursor='')=>inspectKyCommercialReleases({db:f.env.DB,kind:'renewal',limit:1,cursor,now:time});
 assert.equal((await inspect()).checked,0);
 assert.equal((await run('finalize')).advanced,true);
 assert.equal((await inspect()).items[0].reason,'operator_payment_review');
 assert.equal((await inspect(renewal+604801)).items[0].reason,'release_expired_review');
 assert.equal((await run('charge')).advanced,true);
 assert.equal((await inspect()).items[0].reason,'awaiting_signed_payment');
 assert.equal((await inspect(renewal+500)).items[0].reason,'signed_payment_missing');
 assert.equal((await inspect(renewal+500,'in_renewal')).checked,0);
 assert.deepEqual(posts,['finalize','pay']);
 assert.equal(f.count('payment_ledger'),1);
 const x=await executionFixture(t);x.f.failFinalize=true;await x.run('finalize');
 assert.equal((await inspectKyCommercialReleases({db:x.f.env.DB,kind:'renewal',now:x.renewal+500})).items[0].reason,'uncertain_never_retry');
});

test('protected hold monitor accepts an authorized operator while checkout is paused, and denies wrong origin, missing gate, and unauthorized actor',async t=>{
 const {onRequestPost}=await import('../functions/api/ky-commercial-operator.js');
 const f=fixture(t);releaseFixture(f);
 Object.assign(f.env,{LIVE_CHECKOUT_ENABLED:'false',PUBLIC_REGISTRATION_ENABLED:'false',
  LIVE_KY_OPERATOR_API_ACCOUNTS:'["owner"]',LIVE_KY_MONITOR_OPERATOR_ACCOUNTS:'["owner"]'});
 t.mock.method(Date,'now',()=>now*1000);
 t.mock.method(globalThis,'fetch',()=>assert.fail('empty or denied monitor must not read Stripe'));
 const run=(patch={},requestOrigin=origin)=>onRequestPost({env:f.env,request:new Request(origin+'/api/ky-commercial-operator',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+token},
  body:JSON.stringify({action:'monitor',kind:'hold',cursor:'',limit:10,...patch})})});
 assert.equal((await run({},'https://example.test')).status,403);
 assert.equal((await run({limit:11})).status,400);
 f.env.LIVE_KY_HOLD_MONITOR_ENABLED='false';assert.equal((await run()).status,503);
 f.env.LIVE_KY_HOLD_MONITOR_ENABLED='true';f.env.LIVE_KY_MONITOR_OPERATOR_ACCOUNTS='["other"]';assert.equal((await run()).status,403);
 f.env.LIVE_KY_MONITOR_OPERATOR_ACCOUNTS='["owner"]';
 const r=await run();assert.equal(r.status,200);assert.deepEqual(await r.json(),{monitorComplete:true,hasMore:false,nextCursor:null,checked:0,issues:[],paymentAllowed:false});
 assert.equal(f.count('payment_ledger'),0);assert.equal(f.posts.length,0);
});

test('monitor pagination refuses duplicate, reversed or repeated cursor including the lookahead row',async ()=>{
 const {inspectKyCommercialReleases}=await import('../server-preparation/stripe-live-ky-release-monitor.js');
 const row=invoice_id=>({invoice_id,updated_at:now,state:'uncertain',signed_payment:null});
 const inspect=(keys,cursor='')=>inspectKyCommercialReleases({kind:'renewal',now,cursor,limit:1,db:{prepare(q){
  return q.includes('payment_sandbox_environment')?{all:async()=>({success:true,results:[]})}:{bind:()=>({all:async()=>({success:true,results:keys.map(row)})})};
 }}});
 const first=await inspect(['in_a','in_b']);assert.equal(first.hasMore,true);assert.equal(first.nextCursor,'in_a');assert.equal(first.monitorComplete,false);
 const last=await inspect(['in_b'],first.nextCursor);assert.equal(last.monitorComplete,true);assert.equal(last.nextCursor,null);
 for(const [keys,cursor] of [[['in_a','in_a'],''],[['in_b','in_a'],''],[['in_a'],'in_a'],[['in_a','malformed'],'']]){
  assert.equal((await inspect(keys,cursor)).reason,'release_monitor_unavailable');
 }
});

async function refundExecutionFixture(t){
 const {f,subscription}=await heldRenewalFixture(t);releaseFixture(f);
 const at=now+10,operatorToken='b'.repeat(64),operatorHash=createHash('sha256').update(operatorToken).digest('hex');
 f.sql.prepare("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'other',?,?)").run(operatorHash,now,now+3600);
 f.sql.prepare("INSERT INTO customer_refund_requests(review_id,workspace_id,account_id,payment_id,category,requested_at) VALUES('refund','w','owner','pi_fixture','satisfaction',?)").run(now+3);
 f.sql.prepare("INSERT INTO satisfaction_refund_approvals(review_id,approved_by,requested_at,approved_at) VALUES('refund','other',?,?)").run(now+3,now+4);
 assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM live_ky_refund_release_eligible').get().n,1);
 subscription.latest_invoice='in_fixture';
 const invoice={object:'invoice',id:'in_fixture',livemode:true,customer:'cus_fixture',parent:{subscription_details:{subscription:'sub_fixture'}},billing_reason:'subscription_create',status:'paid',currency:'usd',automatic_tax:{enabled:true},
  subtotal_excluding_tax:1900,total_excluding_tax:1900,total:2014,amount_paid:2014,amount_remaining:0,pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0};
 const sess={object:'checkout.session',id:'cs_live_fixture',livemode:true,status:'complete',payment_status:'paid',mode:'subscription',metadata:subscription.metadata,customer:'cus_fixture',subscription:'sub_fixture',invoice:'in_fixture',amount_total:2014,amount_subtotal:1900};
 const pi={object:'payment_intent',id:'pi_fixture',livemode:true,customer:'cus_fixture',status:'succeeded',currency:'usd',amount_received:2014,latest_charge:'ch_fixture'};
 const charge={object:'charge',id:'ch_fixture',livemode:true,customer:'cus_fixture',payment_intent:'pi_fixture',currency:'usd',amount:2014,amount_captured:2014,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}};
 const list=data=>({object:'list',has_more:false,data});
 Object.assign(f.objects,{'/v1/subscriptions/sub_fixture':subscription,'/v1/invoices/in_fixture':invoice,'/v1/checkout/sessions/cs_live_fixture':sess,'/v1/payment_intents/pi_fixture':pi,'/v1/charges/ch_fixture':charge,
  '/v1/subscriptions':list([subscription]),'/v1/invoices':list([invoice]),'/v1/invoiceitems':list([]),
  '/v1/invoice_payments':list([{object:'invoice_payment',livemode:true,invoice:'in_fixture',status:'paid',currency:'usd',amount_paid:2014,payment:{type:'payment_intent',payment_intent:'pi_fixture'},status_transitions:{paid_at:now+2}}])});
 const writes=[],state=()=>f.sql.prepare('SELECT state FROM live_ky_refund_releases').get()?.state;
 const fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.headers.Authorization,'Bearer '+key);assert.equal(opts.redirect,'manual');
  if(opts.method==='GET'){
   if(u.pathname==='/v1/subscriptions')assert.equal(u.search,'?customer=cus_fixture&status=all&limit=2');
   if(u.pathname==='/v1/invoices')assert.equal(u.search,'?customer=cus_fixture&limit=2');
   if(u.pathname==='/v1/invoiceitems')assert.equal(u.search,'?customer=cus_fixture&pending=true&limit=1');
   return f.args.fetcher(url,opts);
  }
  if(opts.method==='DELETE'){
   assert.equal(u.pathname,'/v1/subscriptions/sub_fixture');assert.equal(u.search,'?invoice_now=false&prorate=false');
   assert.equal(state(),'canceling');writes.push('cancel');
   if(f.failCancel)throw Error('fictional uncertain cancellation');
   Object.assign(subscription,{status:'canceled',ended_at:at});return Response.json(subscription);
  }
  assert.equal(opts.method,'POST');assert.equal(u.pathname,'/v1/refunds');assert.equal(opts.headers['Idempotency-Key'],'businesscheck/ky-tax-refund/refund');
  assert.equal(state(),'refunding');assert.deepEqual(Object.fromEntries(new URLSearchParams(opts.body)),{payment_intent:'pi_fixture',amount:'2014',reason:'requested_by_customer'});writes.push('refund');
  if(f.failRefund)throw Error('fictional uncertain refund');
  return Response.json({object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:2014,created:at,status:'succeeded'});
 };
 const {executeApprovedKyTaxRefund}=await import('../server-preparation/stripe-live-ky-refund-release.js');
 const run=(phase,patch={})=>executeApprovedKyTaxRefund({env:f.env,request:f.request(origin,operatorToken),reviewId:'refund',phase,confirmation:phase==='cancel'?'CANCEL APPROVED SUBSCRIPTION':'REFUND EXACT GROSS',clock:()=>at,fetcher,...patch});
 return {f,run,state,writes,at,subscription,invoice,charge};
}
test('KY tax refund requires distinct approval and separate exact cancellation and one gross refund; signed evidence still owns accounting',async t=>{
 const {f,run,state,writes}=await refundExecutionFixture(t);
 assert.equal((await run('refund')).advanced,false);assert.equal((await run('cancel',{request:f.request()})).advanced,false);
 assert.equal((await run('cancel',{confirmation:'wrong'})).advanced,false);assert.deepEqual(writes,[]);
 assert.deepEqual(await run('cancel'),{advanced:true,completed:false,reason:'cancellation_verified'});assert.equal(state(),'canceled');
 assert.equal((await run('cancel')).advanced,false);assert.deepEqual(writes,['cancel']);
 assert.deepEqual(await run('refund'),{advanced:true,completed:false,reason:'refund_submitted_awaiting_signed_event_and_tax_report'});assert.equal(state(),'submitted');
 assert.equal((await run('refund')).advanced,false);assert.deepEqual(writes,['cancel','refund']);
 assert.deepEqual(f.sql.prepare("SELECT actor_id,reason_code FROM admin_audit WHERE action='reserve_ky_tax_refund' ORDER BY reason_code").all().map(r=>({...r})),[{actor_id:'other',reason_code:'cancel'},{actor_id:'other',reason_code:'refund'}]);
 assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);assert.equal(f.count('satisfaction_refund_completions'),0);assert.equal(f.count('account_restrictions'),0);
 assert.equal(f.sql.prepare("SELECT plan_key FROM billing_accounts WHERE workspace_id='w'").get().plan_key,'business');
});
test('KY tax refund ambiguous writes are never replayed and monitor escalates original claims',async t=>{
 const {inspectKyCommercialReleases}=await import('../server-preparation/stripe-live-ky-release-monitor.js');
 for(const phase of ['cancel','refund']){
  const {f,run,state,writes,at}=await refundExecutionFixture(t);
  if(phase==='refund'){assert.equal((await run('cancel')).advanced,true);f.failRefund=true;}else f.failCancel=true;
  assert.deepEqual(await run(phase),{advanced:false,completed:false,reason:'refund_reconciliation_required'});assert.equal(state(),'uncertain');
  assert.equal((await run(phase)).advanced,false);assert.equal((await run('refund')).advanced,false);
  assert.deepEqual(writes,phase==='refund'?['cancel','refund']:['cancel']);
  const monitor=await inspectKyCommercialReleases({db:f.env.DB,kind:'refund',now:at+500});
  assert.equal(monitor.items[0].reason,'uncertain_never_retry');assert.equal(monitor.paymentAllowed,false);
  assert.equal(f.sql.prepare('SELECT refunded_minor FROM payment_ledger').get().refunded_minor,0);assert.equal(f.count('satisfaction_refund_completions'),0);
 }
});
test('KY tax refund blocks conflicting lists, mismatched amounts, post-claim changes and concurrent claims',async t=>{
 for(const scenario of ['extra_invoice','pending_item','wrong_total','revoked_post_claim','concurrent']){
  const {f,run,state,writes,invoice}=await refundExecutionFixture(t);
  if(scenario==='extra_invoice')f.objects['/v1/invoices'].has_more=true;
  if(scenario==='pending_item')f.objects['/v1/invoiceitems'].data.push({object:'invoiceitem'});
  if(scenario==='wrong_total')invoice.total=1900;
  if(scenario==='revoked_post_claim')f.onRead=()=>{if(state()==='canceling')f.sql.exec("UPDATE account_sessions SET revoked_at=1800000010 WHERE account_id='other'");};
  if(scenario==='concurrent'){
   const results=await Promise.all([run('cancel'),run('cancel')]);assert.equal(results.filter(r=>r.advanced).length,1);assert.deepEqual(writes,['cancel']);assert.equal(state(),'canceled');continue;
  }
  assert.equal((await run('cancel')).advanced,false,scenario);assert.deepEqual(writes,[],scenario);assert.equal(state(),scenario==='revoked_post_claim'?'uncertain':undefined,scenario);
 }
});
