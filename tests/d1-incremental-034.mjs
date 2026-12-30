// Real disposable D1 upgrade from an already populated 032 database to 034.
// No cloud bindings, credentials, network provider traffic or remote migration.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {reconcileLiveTaxPaidEvent} from '../server-preparation/stripe-live-tax-payment-reconciliation.js';
import {completeTaxSandboxRefund} from '../server-preparation/stripe-tax-sandbox-completion.js';
import {sessionHash} from '../server-preparation/sessions.js';
import {taxSandboxSchema} from '../server-preparation/stripe-tax-sandbox-routing.js';
import {reserveTaxSandboxCheckout,taxMode} from '../server-preparation/stripe-tax-sandbox-checkout.js';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {upgradeStaging,CONFIRMATION,MIGRATIONS,STAGING_NAME} from '../scripts/staging-upgrade-034.mjs';
const source=fileURLToPath(new URL('../database/',import.meta.url));
const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install));
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-local-refund-upgrade-'));
const config=join(dir,'wrangler.json'),state=join(dir,'state');
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
const allFiles=readdirSync(source).filter(f=>/^\d+_.*\.sql$/.test(f)).sort();
const baseline=allFiles.filter(f=>Number(f.slice(0,3))<=32);
const added=allFiles.filter(f=>Number(f.slice(0,3))>=33&&Number(f.slice(0,3))<=34);
assert.equal(baseline.length,32);assert.deepEqual(added,['033_live_payment_risk_reserve.sql','034_live_refund_execution.sql']);
const now=1800000000,fakeId='00000000-0000-4000-8000-000000000034',separateProduction='00000000-0000-4000-8000-000000000001';
let platform;
async function close(){if(platform){await platform.dispose();platform=undefined;}}
async function connect(){platform=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});}
function migrate(){
 execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});
}
async function rows(query,...params){const prepared=platform.env.DB.prepare(query),r=await (params.length?prepared.bind(...params):prepared).all();assert.ok(r.success,query);return r.results;}
async function write(query,...params){const prepared=platform.env.DB.prepare(query),r=await (params.length?prepared.bind(...params):prepared).run();assert.ok(r.success,query);return r;}
async function snapshot(){
 const result={};
 for(const [table,key] of [['accounts','id'],['workspaces','id'],['memberships','workspace_id,account_id'],['checkout_attempts','id'],['initial_subscription_activations','attempt_id'],['billing_accounts','workspace_id'],['payment_ledger','provider_payment_id'],['refund_reviews','id'],['customer_refund_requests','review_id'],['satisfaction_refund_approvals','review_id'],['admin_audit','id'],['billing_events','provider_event_id']]){
  result[table]=await rows('SELECT * FROM '+table+' ORDER BY '+key);
 }
 return result;
}
try{
 mkdirSync(join(dir,'database'));
 for(const f of baseline)copyFileSync(join(source,f),join(dir,'database',f));
 writeFileSync(config,JSON.stringify({name:'bc-disposable-refund-upgrade',compatibility_date:'2025-11-01',d1_databases:[{binding:'DB',database_name:'fictional-refund-upgrade-only',database_id:fakeId,migrations_dir:'database'}]}));
 migrate();await connect();
 await write("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('reviewer','reviewer@example.test'),('other','other@example.test')");
 await write("INSERT INTO workspaces(id,name) VALUES('w1','Fictional Business'),('w2','Other Fictional Business')");
 await write("INSERT INTO memberships VALUES('w1','owner','owner'),('w2','other','owner')");
 await write("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES('attempt1','w1','owner','business','price_fixture',2900,'open','cs_live_fixture',?,?)",now-1000,now-1000);
 await write("INSERT INTO initial_subscription_activations VALUES('attempt1','evt_paid','pi_fixture','cus_fixture','sub_fixture',?,?,?)",now-900,now+2591000,now-900);
 await write("INSERT INTO customer_refund_requests VALUES('review1','w1','owner','pi_fixture','satisfaction',?)",now-500);
 await write("INSERT INTO satisfaction_refund_approvals VALUES('review1','reviewer',?,?)",now-500,now-400);
 await write("INSERT INTO payment_sandbox_environment VALUES(1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 const before=await snapshot();
 assert.equal((await rows('SELECT name FROM d1_migrations ORDER BY id')).length,32);
 // Protected runner uses real local D1 reads and actual incremental migration.
 // Provider inventory and recovery bookmark are synthetic; no remote bindings.
 let applies=0;
 const client={
  list:()=>[{name:STAGING_NAME,uuid:fakeId},{name:'businesscheck-production',uuid:separateProduction}],
  query:sql=>rows(sql),
  bookmark:()=> '00000001-00000002-00004e2f-00000000000000000000000000000000',
  async apply(){applies++;await close();for(const f of added)copyFileSync(join(source,f),join(dir,'database',f));migrate();await connect();}
 };
 const options={mode:'plan',dbId:fakeId,files:[...MIGRATIONS],client,log(){}};
 await upgradeStaging(options);assert.equal(applies,0);
 await upgradeStaging({...options,mode:'apply',confirmation:CONFIRMATION});assert.equal(applies,1);
 await assert.rejects(upgradeStaging({...options,mode:'apply',confirmation:CONFIRMATION}),/Unexpected migration history/);
 assert.equal(applies,1);
 assert.deepEqual((await rows('SELECT name FROM d1_migrations ORDER BY id')).map(r=>r.name),[...baseline,...added]);
 assert.deepEqual(await snapshot(),before);
 assert.deepEqual(await rows('PRAGMA foreign_key_check'),[]);
 for(const table of ['live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts'])assert.deepEqual(await rows('SELECT * FROM '+table),[]);
 const reserve="INSERT INTO live_refund_execution_attempts(review_id,payment_id,charge_id,amount_minor,executed_by,reserved_at,updated_at) VALUES('review1','pi_fixture','ch_fixture',?,?,?,?)";
 assert.deepEqual(await rows('SELECT id,origin,purpose FROM payment_sandbox_environment'),[{id:1,origin:'https://businesscheck-staging.pages.dev',purpose:'isolated_test_only'}]);
 await assert.rejects(write(reserve,2900,'reviewer',now,now),'staging marker blocks live execution');
 // Only within this disposable local database, remove the test marker to
 // simulate the production-like schema and exercise the reservation guard.
 await write('DELETE FROM payment_sandbox_environment');
 await assert.rejects(write(reserve,2900,'owner',now,now));
 await assert.rejects(write(reserve,1,'reviewer',now,now));
 await write(reserve,2900,'reviewer',now,now);
 assert.equal((await rows("SELECT state FROM live_refund_execution_attempts WHERE review_id='review1'"))[0].state,'reserved');
 await assert.rejects(write(reserve,2900,'reviewer',now,now));
 await assert.rejects(write("DELETE FROM live_refund_execution_attempts"));
 await write("UPDATE live_refund_execution_attempts SET state='uncertain',updated_at=? WHERE review_id='review1'",now+1);
 await assert.rejects(write("UPDATE live_refund_execution_attempts SET state='reserved'"));
 assert.equal((await rows("SELECT status FROM refund_reviews WHERE id='review1'"))[0].status,'approved');
 assert.equal((await rows("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_fixture'"))[0].refunded_minor,0);
 assert.equal((await rows("SELECT COUNT(*) AS n FROM admin_audit WHERE action='reserve_live_refund'"))[0].n,1);
 const after=await snapshot(),reserveAfter=await rows('SELECT * FROM live_refund_execution_attempts');
 await close();migrate();await connect();assert.deepEqual(await snapshot(),after);
 assert.deepEqual(await rows('SELECT * FROM live_refund_execution_attempts'),reserveAfter);
 assert.deepEqual(await rows('PRAGMA foreign_key_check'),[]);
 console.log('PASS: protected runner on real local D1 032 to 034 preserves populated billing/identity/refund data, rejects unsafe reservations, and preserves an uncertain reservation on repeat apply.');
 // Independent, disposable proposal rehearsal only. The proposal is never
 // placed in the repository's real migration directory or applied remotely.
 const origin='https://businesscheck-staging.pages.dev';
 await write("INSERT INTO payment_sandbox_environment VALUES(1,?,'isolated_test_only')",origin);
 await write("INSERT INTO accounts(id,email) VALUES('tax-fixture','tax-fixture@example.test')");
 await write("INSERT INTO workspaces(id,name) VALUES('tax-a','Fictional tax A'),('tax-b','Fictional tax B')");
 await write("INSERT INTO memberships VALUES('tax-a','tax-fixture','owner'),('tax-b','tax-fixture','owner')");
 const policy={enabled:true,currency:'USD',interval:'month',prices:{business:{amountMinor:1900,providerPriceId:'price_fixture_a'},business_plus:{amountMinor:4900,providerPriceId:'price_fixture_b'}}};
 const taxArgs={origin,enabled:true,pairs:[{account:'tax-fixture',workspace:'tax-a'},{account:'tax-fixture',workspace:'tax-b'}],account:'tax-fixture',workspace:'tax-a',plan:'business',policy,now,id:'tax-attempt-a'};
 assert.equal(await reserveTaxSandboxCheckout({...taxArgs,db:platform.env.DB}),null);
 assert.deepEqual(await rows("SELECT * FROM checkout_attempts WHERE workspace_id='tax-a'"),[]);
 assert.equal(await taxSandboxSchema(platform.env.DB),'absent');
 const beforeTax=await snapshot();
 await close();
 copyFileSync(fileURLToPath(new URL('../server-preparation/stripe-tax-ledger-proposal.sql',import.meta.url)),join(dir,'database','035_fixture_tax_proposal.sql'));
 migrate();await connect();
 assert.deepEqual(await snapshot(),beforeTax);
 assert.equal(await taxSandboxSchema(platform.env.DB),'installed');
 const a=await reserveTaxSandboxCheckout({...taxArgs,db:platform.env.DB});
 assert.equal(a?.attemptId,'tax-attempt-a');
 assert.deepEqual(await rows("SELECT * FROM checkout_tax_modes"),[{attempt_id:'tax-attempt-a',environment:'sandbox',mode:taxMode}]);
 // Collision and wrong owner fail closed; no mode can be appended to an old row.
 assert.equal(await reserveTaxSandboxCheckout({...taxArgs,db:platform.env.DB,id:'tax-attempt-duplicate'}),null);
 assert.equal(await reserveTaxSandboxCheckout({...taxArgs,db:platform.env.DB,workspace:'w2',id:'tax-attempt-forbidden'}),null);
 // Check real deferred FK, RETURNING, gross ledger and replay protection.
 await write("UPDATE checkout_attempts SET state='open',provider_session_id='cs_test_fixture_a' WHERE id='tax-attempt-a'");
 const paySQL="INSERT INTO subscription_tax_payments VALUES(?,?,?,?,?,?,'initial',?,?,?,'USD','US','KY','[\"standard_rated\"]',NULL,?,?,?) RETURNING payment_id,gross_minor";
 const vals=['pi_tax_fixture','evt_tax_fixture','in_tax_fixture','tax-attempt-a','cus_tax_fixture','sub_tax_fixture',1900,114,2014,now+2592000,now,now];
 const pay=await write(paySQL,...vals);assert.deepEqual(pay.results,[{payment_id:'pi_tax_fixture',gross_minor:2014}]);
 assert.deepEqual(await rows("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_tax_fixture'"),[{gross_minor:2014}]);
 assert.deepEqual(await rows("SELECT amount_minor,state FROM checkout_attempts WHERE id='tax-attempt-a'"),[{amount_minor:1900,state:'completed'}]);
 await assert.rejects(write(paySQL,...vals));
 const b=await reserveTaxSandboxCheckout({...taxArgs,db:platform.env.DB,workspace:'tax-b',plan:'business_plus',id:'tax-attempt-b'});
 assert.equal(b?.price?.amountMinor,4900);
 assert.deepEqual(await rows("SELECT attempt_id FROM checkout_tax_modes ORDER BY attempt_id"),[{attempt_id:'tax-attempt-a'},{attempt_id:'tax-attempt-b'}]);
 await write("INSERT INTO customer_refund_requests VALUES('tax-review','tax-a','tax-fixture','pi_tax_fixture','satisfaction',?)",now+1);
 await write("INSERT INTO satisfaction_refund_approvals VALUES('tax-review','reviewer',?,?)",now+1,now+2);
 const observeSQL="INSERT INTO sandbox_tax_refund_observations VALUES('pi_tax_fixture','tax-review','in_tax_fixture','re_tax_fixture','evt_tax_refund',1900,114,2014,?) RETURNING payment_id,gross_minor";
 assert.deepEqual((await write(observeSQL,now+3)).results,[{payment_id:'pi_tax_fixture',gross_minor:2014}]);
 await assert.rejects(write(observeSQL,now+4));
 await assert.rejects(write("UPDATE sandbox_tax_refund_observations SET tax_minor=0"));
 assert.deepEqual(await rows("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_tax_fixture'"),[{refunded_minor:0}]);
 assert.deepEqual(await rows("SELECT status FROM refund_reviews WHERE id='tax-review'"),[{status:'approved'}]);
 assert.deepEqual(await rows("SELECT * FROM satisfaction_refund_completions WHERE payment_id='pi_tax_fixture'"),[]);
 assert.deepEqual(await rows('PRAGMA foreign_key_check'),[]);
 console.log('PASS: disposable D1 tax proposal preserves historical rows, atomically reserves mode for $19/$49, and records exact $20.14 gross, replay rejected; no Stripe traffic or remote migration.');

 // Rehearse only in the disposable database: the separate tax refund
 // completion proposal must not alter populated rows on installation.
 const beforeCompletion=await snapshot();
 const observations=await rows('SELECT * FROM sandbox_tax_refund_observations');
 await close();
 copyFileSync(fileURLToPath(new URL('../server-preparation/stripe-tax-sandbox-completion-proposal.sql',import.meta.url)),join(dir,'database','036_fixture_tax_completion_proposal.sql'));
 migrate();await connect();
 assert.deepEqual(await snapshot(),beforeCompletion);
 assert.deepEqual(await rows('SELECT * FROM sandbox_tax_refund_observations'),observations);
 assert.deepEqual(await rows('SELECT * FROM sandbox_tax_refund_completion_evidence'),[]);
 const completionSQL="INSERT INTO sandbox_tax_refund_completion_evidence VALUES('pi_tax_fixture','tax-review','in_tax_fixture','re_tax_fixture','receipt_fixture','refund','sandbox','USD','US','KY',-1900,?, ?, ?,'reviewer',?) RETURNING payment_id,review_id";
 await assert.rejects(write(completionSQL,-115,-2015,now+3,now+5));
 assert.deepEqual(await snapshot(),beforeCompletion);
 assert.deepEqual(await rows('SELECT * FROM sandbox_tax_refund_completion_evidence'),[]);
 // An unrelated downstream duplicate audit is a deliberate fault; neither
 // the completion record nor any policy/ledger mutation may survive.
 await write("INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code) VALUES('sandbox-tax-report-review:tax-review','reviewer','fixture','fixture','fixture','fixture')");
 const faultSnapshot=await snapshot();
 await assert.rejects(write(completionSQL,-114,-2014,now+3,now+5));
 assert.deepEqual(await snapshot(),faultSnapshot);
 assert.deepEqual(await rows('SELECT * FROM sandbox_tax_refund_completion_evidence'),[]);
 await write("DELETE FROM admin_audit WHERE id='sandbox-tax-report-review:tax-review'");
 // Verify the real authenticated adapter against D1 and fictional GET
 // responses. No Stripe network request, real identity, or remote binding.
 const token='7'.repeat(64);
 await write("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'reviewer',?,?)",await sessionHash(token),now,now+100);
 const completionEnv={DB:platform.env.DB,CUSTOMER_AUTH_ENABLED:'true',PAYMENT_SANDBOX_ORIGIN:origin,
 PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED:'true',PAYMENT_SANDBOX_ENABLED:'false',PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED:'false',PAYMENT_SANDBOX_TAX_MODE:taxMode,
 PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:'["reviewer"]',PAYMENT_SANDBOX_TAX_TEST_PAIRS:JSON.stringify(taxArgs.pairs),
 STRIPE_TEST_SECRET:'sk_test_fictional',STRIPE_TEST_EXPECTED_ACCOUNT_ID:'acct_fixture',
 PAYMENT_SANDBOX_TAX_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId:'acct_fixture',receipts:[{reviewId:'tax-review',invoiceId:'in_tax_fixture',refundId:'re_tax_fixture',reportReference:'receipt_fixture',reportKind:'refund',environment:'sandbox',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-1900,reversedTaxMinor:-114,reversedGrossMinor:-2014,reviewedBy:'reviewer',verifiedAt:now+4}]})};
 const objects={
 account:{object:'account',id:'acct_fixture'},
 'refunds/re_tax_fixture':{object:'refund',id:'re_tax_fixture',payment_intent:'pi_tax_fixture',charge:'ch_tax_fixture',currency:'usd',amount:2014,status:'succeeded',created:now+3},
 'invoices/in_tax_fixture':{object:'invoice',id:'in_tax_fixture',livemode:false,customer:'cus_tax_fixture',parent:{subscription_details:{subscription:'sub_tax_fixture'}},billing_reason:'subscription_create',status:'paid',currency:'usd',automatic_tax:{enabled:true},subtotal_excluding_tax:1900,total_excluding_tax:1900,total:2014,amount_paid:2014,post_payment_credit_notes_amount:0,pre_payment_credit_notes_amount:0},
 'payment_intents/pi_tax_fixture':{object:'payment_intent',id:'pi_tax_fixture',livemode:false,customer:'cus_tax_fixture',status:'succeeded',amount_received:2014,currency:'usd',latest_charge:'ch_tax_fixture'},
 'charges/ch_tax_fixture':{object:'charge',id:'ch_tax_fixture',livemode:false,customer:'cus_tax_fixture',payment_intent:'pi_tax_fixture',currency:'usd',amount:2014,amount_captured:2014,paid:true,captured:true,disputed:false,refunded:true,amount_refunded:2014,payment_method_details:{type:'card'}},
 'subscriptions/sub_tax_fixture':{object:'subscription',id:'sub_tax_fixture',livemode:false,customer:'cus_tax_fixture',status:'canceled',ended_at:now+3}};
 let reads=0;
 const fetcher=async(url,options)=>{assert.equal(options.method,'GET');const key=url.replace('https://api.stripe.com/v1/','');assert.ok(Object.hasOwn(objects,key));reads++;return Response.json(objects[key]);};
 const req=()=>new Request(origin+'/api/refund-tax-completion-sandbox',{method:'POST',headers:{Origin:origin,Cookie:'__Host-bc_session='+token}});
 const invoke=(request=req())=>completeTaxSandboxRefund({request,env:completionEnv,reviewId:'tax-review',clock:()=>now+5,fetcher});
 assert.deepEqual(await invoke(new Request(origin+'/api/refund-tax-completion-sandbox',{method:'POST',headers:{Origin:origin}})),{status:401,completed:false});
 assert.equal(reads,0);
 assert.deepEqual(await invoke(),{status:200,completed:true,alreadyCompleted:false});
 assert.equal(reads,6);
 assert.deepEqual(await invoke(),{status:200,completed:true,alreadyCompleted:true});
 assert.equal(reads,6);
 assert.deepEqual(await rows("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_tax_fixture'"),[{refunded_minor:2014}]);
 assert.deepEqual(await rows("SELECT status FROM refund_reviews WHERE id='tax-review'"),[{status:'completed'}]);
 assert.deepEqual(await rows("SELECT plan_key,status,provider_subscription_id,period_end FROM billing_accounts WHERE workspace_id='tax-a'"),[{plan_key:'free',status:'free',provider_subscription_id:null,period_end:null}]);
 assert.deepEqual(await rows("SELECT kind FROM account_restrictions WHERE review_id='tax-review'"),[{kind:'paid_cooldown'}]);
 const completed=await snapshot();
 await assert.rejects(write(completionSQL,-114,-2014,now+3,now+5));
 await assert.rejects(write("DELETE FROM sandbox_tax_refund_completion_evidence"));
 assert.deepEqual(await snapshot(),completed);
 assert.deepEqual(await rows('PRAGMA foreign_key_check'),[]);
 console.log('PASS: disposable D1 tax refund completion proposal requires reviewed reversal evidence; downstream failure fully rolls back, full gross completion and policy are atomic; authenticated adapter and replay verified; no provider or remote operation.');

 // Production-shaped verification in the SAME disposable D1 test only.
 // Remove the fixture marker, add an unrelated fictitious account/workspace;
 // no production binding, Stripe credential, or real monetary action.
 await write('DELETE FROM payment_sandbox_environment');
 // Install the KY-only admission proposal as an additional disposable local
 // migration: this checks D1 parsing and durable trigger enforcement, not
 // production migration authorization.
 await close();
 copyFileSync(fileURLToPath(new URL('../server-preparation/stripe-live-ky-admission-proposal.sql',import.meta.url)),join(dir,'database','037_fixture_ky_admission.sql'));
 copyFileSync(fileURLToPath(new URL('../server-preparation/stripe-live-ky-renewal-release-proposal.sql',import.meta.url)),join(dir,'database','038_fixture_ky_renewal_release.sql'));
 migrate();await connect();
 await write("INSERT INTO accounts(id,email) VALUES('live-tax-fixture','live-tax-fixture@example.test')");
 await write("INSERT INTO workspaces(id,name) VALUES('live-tax-w','Fictional live-shaped tax')");
 await write("INSERT INTO memberships VALUES('live-tax-w','live-tax-fixture','owner')");
 const loc={country:'US',state:'KY',postal_code:'40601',city:'Fictional',line1:'1 Example Street',line2:null};
 const kyKey='01'.repeat(32),kyVersion='fictional-ky-1',kyDigest=createHmac('sha256',Buffer.from(kyKey,'hex')).update(JSON.stringify(['acct_fixture','live-tax-fixture','live-tax-w','live-tax-attempt','cus_live_fixture','kentucky_only',kyVersion,loc.country,loc.state,loc.postal_code,loc.city,loc.line1,loc.line2??''])).digest('hex');
 await write("INSERT INTO live_ky_customer_provisions(workspace_id,account_id,provision_id,provider_account_id,state,created_at,updated_at) VALUES('live-tax-w','live-tax-fixture','live-tax-provision','acct_fixture','creating',?,?)",now,now);
 await write("UPDATE live_ky_customer_provisions SET state='ready',customer_id='cus_live_fixture' WHERE workspace_id='live-tax-w'");
 await write("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('live-tax-attempt','live-tax-w','live-tax-fixture','business_plus','price_fixture_b',4900,?,?)",now,now);
 await write("INSERT INTO checkout_tax_modes VALUES('live-tax-attempt','live',?)",taxMode);
 await write("INSERT INTO live_ky_checkout_admissions VALUES('live-tax-attempt','live-tax-w','live-tax-fixture','cus_live_fixture','acct_fixture',?,?,'KY',?,?)",kyVersion,kyDigest,now,now+300);
 await write("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_tax_fixture' WHERE id='live-tax-attempt'");
 const liveOrigin='https://businesscheckai.com',liveKey='rk_'+'live_'+'x'.repeat(24),signing='whsec_fictional',month=2592000;
 const liveEnv={DB:platform.env.DB,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_TAX_RECONCILIATION_ENABLED:'true',LIVE_TAX_MODE:taxMode,
  LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',LIVE_KY_ADDRESS_DIGEST_KEY:kyKey,
  LIVE_TAX_COLLECTION_POLICY:JSON.stringify({country:'US',regions:['KY'],zeroTaxRules:[]}),STRIPE_LIVE_RESTRICTED_KEY:liveKey,STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',
  STRIPE_LIVE_WEBHOOK_SECRET:signing,LIVE_SUBSCRIPTION_POLICY:JSON.stringify(policy),LIVE_CHECKOUT_ENABLED:'false',PUBLIC_REGISTRATION_ENABLED:'false'};
 const liveObjects={account:{object:'account',id:'acct_fixture'}};
 const metadata={checkout_id:'live-tax-attempt',workspace_id:'live-tax-w',purpose:'subscription',tax_mode:taxMode};
 const automaticTax={enabled:true,status:'complete',liability:{type:'self'}},price={id:'price_fixture_b',livemode:true,unit_amount:4900,currency:'usd',tax_behavior:'exclusive',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
 const list=x=>({object:'list',has_more:false,data:[x]});
 function livePayment(renewal=false){
  const start=now+(renewal?month:0),invoiceId=renewal?'in_live_renewal':'in_live_initial',pi=renewal?'pi_live_renewal':'pi_live_initial',charge=renewal?'ch_live_renewal':'ch_live_initial';
  const tax={type:'tax_rate_details',amount:294,taxable_amount:4900,tax_behavior:'exclusive',taxability_reason:'standard_rated',tax_rate_details:{tax_rate:'txr_fictional'}};
  liveObjects['invoices/'+invoiceId]={object:'invoice',livemode:true,id:invoiceId,customer:'cus_live_fixture',parent:{type:'subscription_details',subscription_details:{subscription:'sub_live_fixture'}},
   billing_reason:renewal?'subscription_cycle':'subscription_create',status:'paid',automatic_tax:automaticTax,currency:'usd',subtotal:4900,subtotal_excluding_tax:4900,total_excluding_tax:4900,total:5194,amount_due:5194,amount_paid:5194,amount_remaining:0,pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,
   customer_address:loc,customer_shipping:null,shipping_cost:null,amount_shipping:0,starting_balance:0,ending_balance:0,customer_tax_exempt:'none',default_tax_rates:[],total_discount_amounts:[],total_pretax_credit_amounts:[],total_taxes:[tax],
   lines:list({quantity:1,amount:4900,pricing:{price_details:{price:'price_fixture_b'}},parent:{type:'subscription_item_details',subscription_item_details:{proration:false,subscription_item:'si_live_fixture'}},period:{start,end:start+month},taxes:[tax],discount_amounts:[],pretax_credit_amounts:[]})};
  liveObjects['subscriptions/sub_live_fixture']={object:'subscription',livemode:true,id:'sub_live_fixture',status:'active',customer:'cus_live_fixture',latest_invoice:invoiceId,metadata,collection_method:'charge_automatically',pause_collection:{behavior:'keep_as_draft',resumes_at:null},cancel_at_period_end:false,cancel_at:null,ended_at:null,automatic_tax:{enabled:true,liability:{type:'self'}},default_tax_rates:[],items:list({id:'si_live_fixture',quantity:1,price,current_period_start:start,current_period_end:start+month})};
  liveObjects['invoice_payments?invoice='+invoiceId+'&limit=2&status=paid']=list({object:'invoice_payment',livemode:true,invoice:invoiceId,status:'paid',currency:'usd',amount_paid:5194,payment:{type:'payment_intent',payment_intent:pi},status_transitions:{paid_at:start}});
  liveObjects['payment_intents/'+pi]={object:'payment_intent',livemode:true,id:pi,status:'succeeded',customer:'cus_live_fixture',currency:'usd',amount_received:5194,latest_charge:charge};
  liveObjects['charges/'+charge]={object:'charge',livemode:true,id:charge,payment_intent:pi,customer:'cus_live_fixture',currency:'usd',amount:5194,amount_captured:5194,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false};
  if(!renewal)liveObjects['checkout/sessions/cs_live_tax_fixture']={object:'checkout.session',livemode:true,id:'cs_live_tax_fixture',status:'complete',mode:'subscription',payment_status:'paid',automatic_tax:automaticTax,client_reference_id:'live-tax-attempt',metadata,amount_subtotal:4900,amount_total:5194,currency:'usd',invoice:invoiceId,subscription:'sub_live_fixture',customer:'cus_live_fixture',total_details:{amount_tax:294,amount_discount:0,amount_shipping:0},customer_details:{address:loc,tax_exempt:'none'},shipping_cost:null,shipping_details:null};
  return invoiceId;
 }
 let liveReads=0;
 const liveFetcher=async(url,opts)=>{assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer '+liveKey);const key=url.replace('https://api.stripe.com/v1/','');assert.ok(Object.hasOwn(liveObjects,key),key);liveReads++;return Response.json(liveObjects[key]);};
 function liveEvent(type,id,objectId,at){
  const payload=JSON.stringify({object:'event',livemode:true,id,type,created:at,data:{object:{id:objectId}}});
  const signature='t='+at+',v1='+createHmac('sha256',signing).update(at+'.'+payload).digest('hex');
  return reconcileLiveTaxPaidEvent({env:liveEnv,request:new Request(liveOrigin+'/api/stripe-webhook-live',{method:'POST'}),rawBody:new TextEncoder().encode(payload),signature,now:at,fetcher:liveFetcher});
 }
 livePayment();
 liveObjects['invoices/in_live_initial'].customer_address={...loc,line1:'2 Example Street'};
 assert.equal((await liveEvent('checkout.session.completed','evt_live_bad_address','cs_live_tax_fixture',now)).applied,false);
 assert.deepEqual(await rows("SELECT gross_minor FROM payment_ledger WHERE workspace_id='live-tax-w'"),[]);
 livePayment();
 assert.deepEqual(await liveEvent('checkout.session.completed','evt_live_tax_initial','cs_live_tax_fixture',now),{applied:true});
 const initialReads=liveReads;
 assert.equal((await liveEvent('checkout.session.completed','evt_live_tax_initial','cs_live_tax_fixture',now)).reason,'already_applied');
 assert.equal(liveReads,initialReads);
 const reserveRenewal=`INSERT INTO live_ky_renewal_releases(invoice_id,subscription_id,attempt_id,previous_end,period_end,base_minor,tax_minor,gross_minor,state,reserved_at,updated_at)
 VALUES(?,'sub_live_fixture','live-tax-attempt',?,?,4900,294,5194,'reserved',?,?)`;
 await write(reserveRenewal,'in_live_renewal',now+month,now+2*month,now+month,now+month);
 await assert.rejects(write(reserveRenewal,'in_live_other',now+month,now+2*month,now+month,now+month));
 await assert.rejects(write("UPDATE live_ky_renewal_releases SET state='charging',invoice_payment_id='inpay_fixture',payment_id='pi_live_renewal'"));
 await write("UPDATE memberships SET role='admin' WHERE workspace_id='live-tax-w' AND account_id='live-tax-fixture'");
 await assert.rejects(write("UPDATE live_ky_renewal_releases SET state='finalizing'"));
 assert.deepEqual(await rows("SELECT state FROM live_ky_renewal_releases"),[{state:'reserved'}]);
 await write("UPDATE memberships SET role='owner' WHERE workspace_id='live-tax-w' AND account_id='live-tax-fixture'");
 await write("UPDATE live_ky_renewal_releases SET state='finalizing'");
 await write("UPDATE live_ky_renewal_releases SET state='finalized',invoice_payment_id='inpay_fixture',payment_id='pi_live_renewal'");
 await write("INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category) VALUES('live-tax-review-fixture','live-tax-w','pi_live_initial','billing_error')");
 await assert.rejects(write("UPDATE live_ky_renewal_releases SET state='charging'"));
 assert.deepEqual(await rows("SELECT state FROM live_ky_renewal_releases"),[{state:'finalized'}]);
 await write("UPDATE refund_reviews SET status='declined' WHERE id='live-tax-review-fixture'");
 await assert.rejects(write("UPDATE live_ky_renewal_releases SET state='charging',updated_at=?",now+month+604801));
 await write("UPDATE live_ky_renewal_releases SET state='charging'");
 await write("UPDATE live_ky_renewal_releases SET state='submitted'");
 await assert.rejects(write("UPDATE live_ky_renewal_releases SET state='charging'"));
 await assert.rejects(write("DELETE FROM live_ky_renewal_releases"));
 const nextInvoice=livePayment(true);
 liveObjects['invoices/'+nextInvoice].customer_address={...loc,postal_code:'40508'};
 assert.equal((await liveEvent('invoice.paid','evt_live_tax_bad_renewal',nextInvoice,now+month)).applied,false);
 assert.deepEqual(await rows("SELECT period_end FROM billing_accounts WHERE workspace_id='live-tax-w'"),[{period_end:now+month}]);
 livePayment(true);
 assert.deepEqual(await liveEvent('invoice.paid','evt_live_tax_renewal',nextInvoice,now+month),{applied:true});
 assert.equal((await liveEvent('invoice.paid','evt_live_tax_renewal_duplicate',nextInvoice,now+month)).reason,'already_applied');
 assert.deepEqual(await rows("SELECT gross_minor FROM payment_ledger WHERE workspace_id='live-tax-w' ORDER BY provider_payment_id"),[{gross_minor:5194},{gross_minor:5194}]);
 assert.deepEqual(await rows("SELECT plan_key,period_end FROM billing_accounts WHERE workspace_id='live-tax-w'"),[{plan_key:'business_plus',period_end:now+2*month}]);
 assert.deepEqual(await rows('PRAGMA foreign_key_check'),[]);
 console.log('PASS: exact D1 Kentucky renewal release rechecks current owner, refund review and release expiry before provider-write reservation.');
 console.log('PASS: real disposable D1 live-shaped signed tax initial and renewal, exact gross, replay protection and paid-through verified using fictional provider reads only.');

}finally{await close();rmSync(dir,{recursive:true,force:true});}

