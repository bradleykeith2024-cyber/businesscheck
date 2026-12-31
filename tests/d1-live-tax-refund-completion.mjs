// Isolated production-shaped D1 rehearsal. No sandbox completion proposal,
// cloud bindings, Stripe credentials, real customers, or remote writes.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sessionHash} from '../server-preparation/sessions.js';
import {verifyLiveTaxRefundEvent} from '../server-preparation/stripe-live-tax-lifecycle-refund.js';
import {inspectKyCommercialReleases} from '../server-preparation/stripe-live-ky-release-monitor.js';
import {executeApprovedKyTaxRefund} from '../server-preparation/stripe-live-ky-refund-release.js';
import {completeLiveTaxRefund,liveTaxRefundSchemaVerified} from '../server-preparation/stripe-live-tax-refund-completion.js';

const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install));
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-live-tax-refund-rehearsal-')),config=join(dir,'wrangler.json'),state=join(dir,'state');
const cliEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(cliEnv,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
const now=1800000000,providerAccount='acct_fictional',origin='https://businesscheckai.com',secret='rk_'+'live_'+'x'.repeat(24),signing='whsec_fictional';
let platform;
try{
 const source=fileURLToPath(new URL('../database/',import.meta.url));mkdirSync(join(dir,'database'));
 for(const f of readdirSync(source).filter(x=>/^\d+_.*\.sql$/.test(x)))copyFileSync(join(source,f),join(dir,'database',f));
 for(const [name,file] of [['035_tax','stripe-tax-ledger-proposal.sql'],['036_ky','stripe-live-ky-admission-proposal.sql'],['037_review','stripe-live-tax-refund-completion-proposal.sql'],['038_renewal','stripe-live-ky-renewal-release-proposal.sql'],['039_release','stripe-live-ky-refund-release-proposal.sql']])
  copyFileSync(fileURLToPath(new URL('../server-preparation/'+file,import.meta.url)),join(dir,'database',name+'.sql'));
 writeFileSync(config,JSON.stringify({name:'bc-fictional-live-tax-review',compatibility_date:'2025-11-01',d1_databases:[{binding:'DB',database_name:'fictional-live-tax-review-only',database_id:'00000000-0000-4000-8000-000000000081',migrations_dir:'database'}]}));
 execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{cwd:dir,env:cliEnv,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});
 platform=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});
 const db=platform.env.DB;
 async function q(query,...params){const result=await db.prepare(query).bind(...params).all();assert.equal(result.success,true,query);return result.results;}
 assert.equal(await liveTaxRefundSchemaVerified(db),true);
 assert.deepEqual(await q('SELECT * FROM payment_sandbox_environment'),[]);
 assert.deepEqual(await q("SELECT name FROM sqlite_master WHERE name='sandbox_tax_refund_completion_evidence'"),[]);
 await q("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('reviewer','reviewer@example.test')");
 await q("INSERT INTO workspaces(id,name) VALUES('w','Fictional workspace')");
 await q("INSERT INTO memberships VALUES('w','owner','owner')");
 await q("INSERT INTO live_ky_customer_provisions(workspace_id,account_id,provision_id,provider_account_id,state,created_at,updated_at) VALUES('w','owner','provision',?,'creating',?,?)",providerAccount,now,now);
 await q("UPDATE live_ky_customer_provisions SET state='ready',customer_id='cus_fixture'");
 await q("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES('attempt','w','owner','business','price_fixture',1900,?,?)",now,now);
 await q("INSERT INTO checkout_tax_modes VALUES('attempt','live','stripe_automatic_exclusive')");
 await q("INSERT INTO live_ky_checkout_admissions VALUES('attempt','w','owner','cus_fixture',?,'fixture-1',?,'KY',?,?)",providerAccount,'a'.repeat(64),now,now+300);
 await q("UPDATE checkout_attempts SET state='open',provider_session_id='cs_live_fixture'");
 assert.deepEqual(await q("INSERT INTO subscription_tax_payments VALUES('pi_fixture','evt_initial','in_fixture','attempt','cus_fixture','sub_fixture','initial',1900,114,2014,'USD','US','KY','[\"standard_rated\"]',NULL,?,?,?) RETURNING payment_id,gross_minor",now+2592000,now,now),[{payment_id:'pi_fixture',gross_minor:2014}]);
 await q("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_fixture','satisfaction',?)",now+1);
 await q("INSERT INTO satisfaction_refund_approvals VALUES('review','reviewer',?,?)",now+1,now+10);
 const token='b'.repeat(64);
 await q("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,'reviewer',?,?)",await sessionHash(token),now,now+3600);
 const env={DB:db,CUSTOMER_AUTH_ENABLED:'true',LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_TAX_RECONCILIATION_ENABLED:'true',LIVE_TAX_REFUND_RECONCILIATION_ENABLED:'true',LIVE_TAX_REFUND_OBSERVATION_ENABLED:'true',LIVE_TAX_REFUND_COMPLETION_ENABLED:'true',LIVE_TAX_MODE:'stripe_automatic_exclusive',LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',STRIPE_LIVE_ACCOUNT_ID:providerAccount,STRIPE_LIVE_RESTRICTED_KEY:secret,STRIPE_LIVE_WEBHOOK_SECRET:signing,LIVE_KY_REFUND_EXECUTION_ENABLED:'true',LIVE_KY_REFUND_RELEASE_READY:'true',LIVE_KY_RELEASE_MONITOR_READY:'true',LIVE_KY_REFUND_EXECUTION_OPERATORS:'["reviewer"]',LIVE_TAX_REFUND_OPERATOR_ACCOUNTS:'["reviewer"]',LIVE_TAX_REFUND_REVIEWED_RECEIPTS:JSON.stringify({expectedAccountId:providerAccount,receipts:[{reviewId:'review',invoiceId:'in_fixture',refundId:'re_fixture',reportReference:'report_fixture',reportKind:'refund',environment:'live',currency:'USD',country:'US',region:'KY',reversedBaseMinor:-1900,reversedTaxMinor:-114,reversedGrossMinor:-2014,reviewedBy:'reviewer',verifiedAt:now+50}]})};
 const objects={
  account:{object:'account',id:providerAccount},
  'refunds/re_fixture':{object:'refund',id:'re_fixture',payment_intent:'pi_fixture',charge:'ch_fixture',currency:'usd',amount:2014,status:'succeeded',created:now+35},
  'invoices/in_fixture':{object:'invoice',id:'in_fixture',livemode:true,customer:'cus_fixture',parent:{subscription_details:{subscription:'sub_fixture'}},billing_reason:'subscription_create',status:'paid',currency:'usd',automatic_tax:{enabled:true},subtotal_excluding_tax:1900,total_excluding_tax:1900,total:2014,amount_paid:2014,amount_remaining:0,post_payment_credit_notes_amount:0,pre_payment_credit_notes_amount:0},
  'payment_intents/pi_fixture':{object:'payment_intent',id:'pi_fixture',livemode:true,customer:'cus_fixture',status:'succeeded',amount_received:2014,currency:'usd',latest_charge:'ch_fixture'},
  'charges/ch_fixture':{object:'charge',id:'ch_fixture',livemode:true,payment_intent:'pi_fixture',customer:'cus_fixture',currency:'usd',amount:2014,amount_captured:2014,paid:true,captured:true,disputed:false,refunded:false,amount_refunded:0,payment_method_details:{type:'card'}},
  'subscriptions/sub_fixture':{object:'subscription',id:'sub_fixture',livemode:true,customer:'cus_fixture',status:'active',ended_at:null,collection_method:'charge_automatically',pause_collection:{behavior:'keep_as_draft',resumes_at:null},cancel_at_period_end:false,cancel_at:null,latest_invoice:'in_fixture',automatic_tax:{enabled:true},metadata:{purpose:'subscription',tax_mode:'stripe_automatic_exclusive',checkout_id:'attempt',workspace_id:'w'}}
 };
 const sub=objects['subscriptions/sub_fixture'],inv=objects['invoices/in_fixture'],charge=objects['charges/ch_fixture'],refund=objects['refunds/re_fixture'];
 const list=x=>({object:'list',has_more:false,data:x});
 objects['checkout/sessions/cs_live_fixture']={object:'checkout.session',id:'cs_live_fixture',livemode:true,status:'complete',payment_status:'paid',mode:'subscription',customer:'cus_fixture',subscription:'sub_fixture',invoice:'in_fixture',amount_total:2014,amount_subtotal:1900,metadata:sub.metadata};
 objects['invoice_payments?invoice=in_fixture&limit=2&status=paid']=list([{object:'invoice_payment',livemode:true,invoice:'in_fixture',status:'paid',currency:'usd',amount_paid:2014,payment:{type:'payment_intent',payment_intent:'pi_fixture'},status_transitions:{paid_at:now}}]);
 objects['subscriptions?customer=cus_fixture&status=all&limit=2']=list([sub]);
 objects['invoices?customer=cus_fixture&limit=2']=list([inv]);
 objects['invoiceitems?customer=cus_fixture&pending=true&limit=1']=list([]);
 let writes=0;
 const fetcher=async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer '+secret);const key=url.replace('https://api.stripe.com/v1/','');
  if(opts.method==='GET'){assert.ok(Object.hasOwn(objects,key),key);return Response.json(objects[key]);}
  writes++;
  if(opts.method==='DELETE'){
   assert.equal(key,'subscriptions/sub_fixture?invoice_now=false&prorate=false');
   assert.deepEqual(await q('SELECT state FROM live_ky_refund_releases'),[{state:'canceling'}]);
   Object.assign(sub,{status:'canceled',ended_at:now+25});return Response.json(sub);
  }
  assert.equal(opts.method,'POST');assert.equal(key,'refunds');assert.deepEqual(Object.fromEntries(new URLSearchParams(opts.body)),{payment_intent:'pi_fixture',amount:'2014',reason:'requested_by_customer'});
  assert.deepEqual(await q('SELECT state FROM live_ky_refund_releases'),[{state:'refunding'}]);
  Object.assign(charge,{refunded:true,amount_refunded:2014});return Response.json(refund);
 };
 const operator=(phase)=>executeApprovedKyTaxRefund({env,request:new Request(origin+'/api/future',{method:'POST',headers:{Origin:origin,Cookie:'__Host-bc_session='+token}}),reviewId:'review',phase,confirmation:phase==='cancel'?'CANCEL APPROVED SUBSCRIPTION':'REFUND EXACT GROSS',clock:()=>now+(phase==='cancel'?30:40),fetcher});
 const event=async()=>{const at=now+45,body=JSON.stringify({object:'event',livemode:true,id:'evt_refund',type:'refund.updated',created:at,data:{object:{id:'re_fixture'}}});
  return verifyLiveTaxRefundEvent({env,request:new Request(origin+'/api/stripe-webhook-live',{method:'POST'}),rawBody:new TextEncoder().encode(body),signature:'t='+at+',v1='+createHmac('sha256',signing).update(at+'.'+body).digest('hex'),now:at,fetcher,recordObservation:true});};
 const complete=()=>completeLiveTaxRefund({env,request:new Request(origin+'/api/future',{method:'POST',headers:{Origin:origin,Cookie:'__Host-bc_session='+token}}),reviewId:'review',clock:()=>now+60,fetcher});
 assert.equal((await complete()).completed,false);
 assert.equal((await operator('refund')).advanced,false);
 await q("CREATE TRIGGER fictional_reserve_failure BEFORE INSERT ON admin_audit WHEN NEW.action='reserve_ky_tax_refund' BEGIN SELECT RAISE(ABORT,'fictional failure'); END");
 assert.equal((await operator('cancel')).advanced,false);
 assert.equal(writes,0);assert.deepEqual(await q('SELECT state FROM live_ky_refund_releases'),[]);
 await q('DROP TRIGGER fictional_reserve_failure');
 assert.equal((await operator('cancel')).advanced,true);assert.equal((await operator('cancel')).advanced,false);
 assert.equal((await operator('refund')).advanced,true);assert.equal((await operator('refund')).advanced,false);
 assert.equal(writes,2);
 assert.deepEqual(await q('SELECT state FROM live_ky_refund_releases'),[{state:'submitted'}]);
 assert.equal((await inspectKyCommercialReleases({db,kind:'refund',now:now+40})).items[0].reason,'awaiting_signed_refund');
 assert.equal((await event()).verified,true);
 assert.equal((await inspectKyCommercialReleases({db,kind:'refund',now:now+45})).items[0].reason,'tax_report_review_required');
 assert.equal((await event()).verified,true);
 assert.deepEqual(await q('SELECT payment_id,gross_minor FROM live_tax_refund_observations'),[{payment_id:'pi_fixture',gross_minor:2014}]);
 await assert.rejects(q("UPDATE live_tax_refund_observations SET tax_minor=0"));
 assert.deepEqual(await q('SELECT * FROM satisfaction_refund_completions'),[]);
 await q("CREATE TRIGGER fictional_audit_failure BEFORE INSERT ON admin_audit WHEN NEW.action='verify_live_tax_refund_receipt' BEGIN SELECT RAISE(ABORT,'fictional failure'); END");
 assert.equal((await complete()).completed,false);
 assert.deepEqual(await q('SELECT * FROM live_tax_refund_receipts'),[]);
 assert.deepEqual(await q('SELECT refunded_minor FROM payment_ledger'),[{refunded_minor:0}]);
 await q('DROP TRIGGER fictional_audit_failure');
 assert.deepEqual(await complete(),{status:200,completed:true,alreadyCompleted:false});
 assert.deepEqual(await complete(),{status:200,completed:true,alreadyCompleted:true});
 assert.equal((await event()).reason,'already_completed');
 assert.equal((await inspectKyCommercialReleases({db,kind:'refund',now:now+60})).items[0].reason,'reconciled');
 assert.deepEqual(await q('SELECT refunded_minor FROM payment_ledger'),[{refunded_minor:2014}]);
 assert.deepEqual(await q('SELECT plan_key FROM billing_accounts'),[{plan_key:'free'}]);
 assert.deepEqual(await q('SELECT kind FROM account_restrictions'),[{kind:'paid_cooldown'}]);
 assert.deepEqual(await q('PRAGMA foreign_key_check'),[]);
 console.log('PASS: separate disposable production-shaped D1 signed tax refund observation, privileged cancellation and exact gross refund, independent reviewed receipt, atomic rollback/completion, replay and policy verified with mocked provider responses; no Stripe traffic or remote migration.');
}finally{if(platform)await platform.dispose();rmSync(dir,{recursive:true,force:true});}
