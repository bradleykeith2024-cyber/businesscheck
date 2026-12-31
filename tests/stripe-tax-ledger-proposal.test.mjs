import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const now=1800000000,month=30*86400;
const dir=new URL('../database/',import.meta.url);
const proposal=new URL('../server-preparation/stripe-tax-ledger-proposal.sql',import.meta.url);
function setup(t,{sandbox=false}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('PRAGMA foreign_keys=ON');
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())db.exec(readFileSync(new URL(file,dir),'utf8'));
 db.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'),('other-w','Other'); INSERT INTO memberships VALUES('w','owner','owner'),('other-w','other','owner');");
 if(sandbox)db.exec("INSERT INTO payment_sandbox_environment VALUES(1,'https://example.test','isolated_test_only')");
 function reserve({id='a',workspace='w',account='owner',base=1900,environment=sandbox?'sandbox':'live',tax=true}={}){
  db.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,created_at,updated_at) VALUES(?,?,?,?,?,?,'creating',?,?)").run(id,workspace,account,[1900,2900].includes(base)?'business':'business_plus',[1900,2900].includes(base)?'price_business':'price_pro',base,now-100,now-100);
  if(tax)db.prepare("INSERT INTO checkout_tax_modes VALUES(?,?,'stripe_automatic_exclusive')").run(id,environment);
  db.prepare("UPDATE checkout_attempts SET state='open',provider_session_id=?,updated_at=? WHERE id=?").run((sandbox?'cs_test_':'cs_live_')+id,now-10,id);
 }
 function install(){db.exec(readFileSync(proposal,'utf8'));}
 function insert(patch={}){
  const x={payment_id:'pi_1',event_id:'evt_1',invoice_id:'in_1',attempt_id:'a',customer_id:'cus_1',subscription_id:'sub_1',kind:'initial',base_minor:1900,tax_minor:114,gross_minor:2014,currency:'USD',country:'US',region:'KY',reason_codes:'["standard_rated"]',previous_end:null,period_end:now+month,paid_at:now,recorded_at:now,...patch};
  db.prepare("INSERT INTO subscription_tax_payments("+Object.keys(x).join(',')+") VALUES("+Object.keys(x).map(()=>'?').join(',')+")").run(...Object.values(x));
 }
 const count=table=>db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
 return {db,reserve,install,insert,count};
}
test('proposed schema is additive for prior data and legacy unmarked activation still records catalog amount',t=>{
 const {db,reserve,install,count}=setup(t);
 reserve({id:'legacy',tax:false,base:2900});
 db.prepare("INSERT INTO initial_subscription_activations VALUES('legacy','evt_legacy','pi_legacy','cus_legacy','sub_legacy',?,?,?)").run(now,now+month,now);
 install();assert.equal(db.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_legacy'").get().gross_minor,2900);
 reserve({id:'legacy2',tax:false,workspace:'other-w',account:'other',base:5900});
 db.prepare("INSERT INTO initial_subscription_activations VALUES('legacy2','evt_l2','pi_l2','cus_l2','sub_l2',?,?,?)").run(now,now+month,now);
 assert.equal(db.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_l2'").get().gross_minor,5900);
 assert.equal(count('subscription_tax_payments'),0);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('taxed initial and taxed renewal atomically store full gross, while base and entitlement remain accurate',t=>{
 for(const sandbox of [false,true]){
  const {db,reserve,install,insert,count}=setup(t,{sandbox});install();reserve();
  assert.throws(()=>db.prepare("INSERT INTO initial_subscription_activations VALUES('a','evt_bypass','pi_bypass','cus_1','sub_1',?,?,?)").run(now,now+month,now),/tax evidence required/);
  insert();
  assert.equal(db.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_1'").get().gross_minor,2014);
  assert.equal(db.prepare("SELECT amount_minor FROM checkout_attempts WHERE id='a'").get().amount_minor,1900);
  assert.equal(db.prepare("SELECT plan_key FROM billing_accounts WHERE workspace_id='w'").get().plan_key,'business');
  assert.throws(()=>db.prepare("INSERT INTO subscription_renewals VALUES('evt_bypass2','pi_bypass2','w','cus_1','sub_1','business','price_business',1900,?,?,?,?)").run(now+month,now+2*month,now+month,now+month),/tax evidence required/);
  insert({payment_id:'pi_2',event_id:'evt_2',invoice_id:'in_2',kind:'renewal',tax_minor:133,gross_minor:2033,region:'IN',previous_end:now+month,period_end:now+2*month,paid_at:now+month,recorded_at:now+month});
  assert.equal(db.prepare("SELECT gross_minor FROM payment_ledger WHERE provider_payment_id='pi_2'").get().gross_minor,2033);
  assert.equal(db.prepare("SELECT amount_minor FROM subscription_renewals WHERE payment_id='pi_2'").get().amount_minor,1900);
  assert.equal(db.prepare("SELECT period_end FROM billing_accounts WHERE workspace_id='w'").get().period_end,now+2*month);
  assert.equal(count('subscription_tax_payments'),2);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});
test('tax records, reserved mode, duplicates and invalid or restricted payments fail closed with no partial writes',t=>{
 const {db,reserve,install,insert,count}=setup(t);install();reserve();
 for(const patch of [{gross_minor:1900},{base_minor:4900,tax_minor:294,gross_minor:5194},{tax_minor:-1,gross_minor:1899},{region:'ZZ'},{reason_codes:'["unapproved_reason"]'},{tax_minor:0,gross_minor:1900,reason_codes:'["standard_rated"]'},{attempt_id:'missing'},{kind:'renewal',previous_end:now-month},{reason_codes:'bad'}]){
  assert.throws(()=>insert(patch));assert.equal(count('subscription_tax_payments'),0);assert.equal(count('payment_ledger'),0);assert.equal(count('initial_subscription_activations'),0);
 }
 db.exec("DELETE FROM memberships WHERE workspace_id='w' AND account_id='owner'");
 assert.throws(()=>insert(),/checkout requires reconciliation/);assert.equal(count('subscription_tax_payments'),0);assert.equal(count('payment_ledger'),0);
 db.exec("INSERT INTO memberships VALUES('w','owner','owner')");insert();assert.throws(()=>insert());
 assert.throws(()=>db.exec("UPDATE subscription_tax_payments SET tax_minor=0,gross_minor=1900"));assert.throws(()=>db.exec("DELETE FROM subscription_tax_payments"));
 assert.throws(()=>db.exec("UPDATE checkout_tax_modes SET environment='sandbox'"));assert.throws(()=>db.exec("DELETE FROM checkout_tax_modes"));
 assert.equal(count('billing_events'),1);assert.equal(count('payment_ledger'),1);assert.equal(count('subscription_tax_payments'),1);
 const renew={payment_id:'pi_2',event_id:'evt_2',invoice_id:'in_2',kind:'renewal',tax_minor:133,gross_minor:2033,previous_end:now+month,period_end:now+2*month,paid_at:now+month,recorded_at:now+month};
 assert.throws(()=>insert({...renew,customer_id:'cus_wrong'}));assert.throws(()=>insert({...renew,previous_end:now+month-1}));assert.equal(count('subscription_tax_payments'),1);assert.equal(count('payment_ledger'),1);
});
test('sandbox/live environment mismatch never reserves tax mode or applies a payment',t=>{
 const f=setup(t);f.install();
 assert.throws(()=>f.reserve({environment:'sandbox'}),/tax mode reservation invalid/);
 f.db.prepare("INSERT INTO checkout_tax_modes VALUES('a','live','stripe_automatic_exclusive')").run();
 f.db.exec("UPDATE checkout_attempts SET provider_session_id='cs_test_a',state='open' WHERE id='a'");
 assert.throws(()=>f.insert(),/tax payment requires reconciliation/);
 assert.equal(f.count('payment_ledger'),0);
});

test('tax mode including a synthetic zero-tax payment cannot use legacy refund execution or completion',t=>{
 for(const sandbox of [false,true]){
  for(const tax of [0,114]){
   const {db,reserve,install,insert,count}=setup(t,{sandbox});install();reserve();
   insert({tax_minor:tax,gross_minor:1900+tax,reason_codes:tax?'["standard_rated"]':'["product_exempt"]'});
   // Preserve the customer's ability to request a refund and receive review.
   db.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_1','satisfaction',?)").run(now+1);
   db.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+2);
   assert.throws(()=>db.prepare("INSERT INTO live_refund_execution_attempts(review_id,payment_id,charge_id,amount_minor,executed_by,reserved_at,updated_at) VALUES('review','pi_1','ch_1',?,'other',?,?)").run(1900+tax,now+3,now+3));
   assert.throws(()=>db.prepare("INSERT INTO satisfaction_refund_completions VALUES('review','evt_ref','re_1','pi_1','owner',?,?,?)").run(1900+tax,now+3,now+3),/tax refund completion requires dedicated reconciliation/);
   assert.equal(count('live_refund_execution_attempts'),0);assert.equal(count('satisfaction_refund_completions'),0);
   assert.equal(db.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_1'").get().refunded_minor,0);
   assert.equal(db.prepare("SELECT status FROM refund_reviews WHERE id='review'").get().status,'approved');
   assert.equal(db.prepare("SELECT status FROM billing_accounts WHERE workspace_id='w'").get().status,'active');
   assert.equal(count('account_restrictions'),0);
  }
 }
});

test('legacy refund reservation and completion remain available on an unmarked live payment',t=>{
 const {db,reserve,install,count}=setup(t);install();reserve({tax:false,base:2900});
 db.prepare("INSERT INTO initial_subscription_activations VALUES('a','evt_1','pi_1','cus_1','sub_1',?,?,?)").run(now,now+month,now);
 db.prepare("INSERT INTO customer_refund_requests VALUES('review','w','owner','pi_1','satisfaction',?)").run(now+1);
 db.prepare("INSERT INTO satisfaction_refund_approvals VALUES('review','other',?,?)").run(now+1,now+2);
 db.prepare("INSERT INTO live_refund_execution_attempts(review_id,payment_id,charge_id,amount_minor,executed_by,reserved_at,updated_at) VALUES('review','pi_1','ch_1',2900,'other',?,?)").run(now+3,now+3);
 db.prepare("INSERT INTO satisfaction_refund_completions VALUES('review','evt_ref','re_1','pi_1','owner',2900,?,?)").run(now+3,now+3);
 assert.equal(count('live_refund_execution_attempts'),1);assert.equal(count('satisfaction_refund_completions'),1);
 assert.equal(db.prepare("SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id='pi_1'").get().refunded_minor,2900);
 assert.equal(db.prepare("SELECT plan_key FROM billing_accounts WHERE workspace_id='w'").get().plan_key,'free');
 assert.equal(count('account_restrictions'),1);
});

test('superseded no-tax plans are historical only and cannot reserve the new tax-mode',t=>{
 for(const base of [2900,5900]){
  const {install,reserve,count}=setup(t);install();
  assert.throws(()=>reserve({base}),/tax mode reservation invalid/);
  assert.equal(count('checkout_tax_modes'),0);assert.equal(count('payment_ledger'),0);
 }
});
