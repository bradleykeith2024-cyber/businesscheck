import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';

const now=1800000000,month=30*86400;
const dir=new URL('../database/',import.meta.url);
const read=path=>readFileSync(new URL('../server-preparation/'+path,import.meta.url),'utf8');
function setup(t,{sandbox=true}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('PRAGMA foreign_keys=ON');
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())db.exec(readFileSync(new URL(file,dir),'utf8'));
 db.exec("INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('admin','admin@example.test'),('second','second@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','Fictional 1'),('w2','Fictional 2'); INSERT INTO memberships VALUES('w1','owner','owner'),('w2','owner','owner');");
 if(sandbox)db.exec("INSERT INTO payment_sandbox_environment VALUES(1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 db.exec(read('stripe-tax-ledger-proposal.sql'));
 function fixture(suffix='1',base=1900,tax=114,{observe=sandbox,taxed=true}={}){
  const w='w'+suffix,a='a'+suffix,pi='pi_'+suffix;
  db.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES(?,?,'owner',?,?,?,?,?)").run(a,w,[1900,2900].includes(base)?'business':'business_plus','price_'+suffix,base,now-100,now-100);
  if(taxed)db.prepare("INSERT INTO checkout_tax_modes VALUES(?,?,'stripe_automatic_exclusive')").run(a,sandbox?'sandbox':'live');
  db.prepare("UPDATE checkout_attempts SET state='open',provider_session_id=?,updated_at=? WHERE id=?").run((sandbox?'cs_test_':'cs_live_')+suffix,now-10,a);
  if(taxed){
   const x={payment_id:pi,event_id:'evt_pay'+suffix,invoice_id:'in_'+suffix,attempt_id:a,customer_id:'cus_'+suffix,subscription_id:'sub_'+suffix,kind:'initial',base_minor:base,tax_minor:tax,gross_minor:base+tax,currency:'USD',country:'US',region:'KY',reason_codes:tax?'["standard_rated"]':'["product_exempt"]',previous_end:null,period_end:now+month,paid_at:now,recorded_at:now};
   db.prepare('INSERT INTO subscription_tax_payments('+Object.keys(x).join(',')+') VALUES('+Object.keys(x).map(()=>'?').join(',')+')').run(...Object.values(x));
  }else db.prepare("INSERT INTO initial_subscription_activations VALUES(?,?,?,?,?,?,?,?)").run(a,'evt_pay'+suffix,pi,'cus_'+suffix,'sub_'+suffix,now,now+month,now);
  db.prepare("INSERT INTO customer_refund_requests VALUES(?,?,'owner',?,'satisfaction',?)").run('review'+suffix,w,pi,now+1);
  db.prepare("INSERT INTO satisfaction_refund_approvals VALUES(?,'admin',?,?)").run('review'+suffix,now+1,now+2);
  if(observe)db.prepare("INSERT INTO sandbox_tax_refund_observations VALUES(?,?,?,?,?,?,?,?,?)").run(pi,'review'+suffix,'in_'+suffix,'re_'+suffix,'evt_ref'+suffix,base,tax,base+tax,now+4);
 }
 function attest(suffix='1',base=1900,tax=114,patch={}){
  const x={payment_id:'pi_'+suffix,review_id:'review'+suffix,invoice_id:'in_'+suffix,refund_id:'re_'+suffix,report_reference:'receipt_'+suffix,report_kind:'refund',environment:'sandbox',currency:'USD',country:'US',region:'KY',reversed_base_minor:-base,reversed_tax_minor:-tax,reversed_gross_minor:-(base+tax),refund_created_at:now+3,reviewed_by:'second',reviewed_at:now+5,...patch};
  return db.prepare('INSERT INTO sandbox_tax_refund_completion_evidence('+Object.keys(x).join(',')+') VALUES('+Object.keys(x).map(()=>'?').join(',')+')').run(...Object.values(x));
 }
 const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n;
 const install=()=>db.exec(read('stripe-tax-sandbox-completion-proposal.sql'));
 const state=(suffix='1')=>({ledger:db.prepare('SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id=?').get('pi_'+suffix).refunded_minor,review:db.prepare('SELECT status FROM refund_reviews WHERE id=?').get('review'+suffix).status,billing:db.prepare('SELECT status,plan_key,provider_subscription_id,period_end FROM billing_accounts WHERE workspace_id=?').get('w'+suffix)});
 const held=(suffix='1')=>{const s=state(suffix);assert.equal(s.ledger,0);assert.equal(s.review,'approved');assert.equal(s.billing.status,'active');};
 return {db,fixture,attest,count,install,state,held};
}
test('both approved plans complete full gross only after matching reviewed reversal; policy and audit applied atomically',t=>{
 const f=setup(t);f.fixture();f.fixture('2',4900,294);f.install();f.held();f.held('2');
 f.attest();assert.equal(f.state().ledger,2014);assert.equal(f.state().review,'completed');assert.deepEqual({...f.state().billing},{status:'free',plan_key:'free',provider_subscription_id:null,period_end:null});
 assert.equal(f.db.prepare("SELECT kind FROM account_restrictions WHERE review_id='review1'").get().kind,'paid_cooldown');
 f.attest('2',4900,294);assert.equal(f.state('2').ledger,5194);assert.equal(f.state('2').billing.status,'free');assert.equal(f.db.prepare("SELECT kind FROM account_restrictions WHERE review_id='review2'").get().kind,'permanent');
 assert.equal(f.count('sandbox_tax_refund_completion_evidence'),2);assert.equal(f.count('satisfaction_refund_completions'),2);
 assert.equal(f.db.prepare("SELECT count(*) n FROM admin_audit WHERE action='verify_sandbox_tax_refund_receipt'").get().n,2);
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('money-only observation and legacy bypass remain held; wrong receipt identity, cents, mode, reviewer and chronology fail closed',t=>{
 const f=setup(t);f.fixture();f.install();
 assert.throws(()=>f.db.prepare("INSERT INTO satisfaction_refund_completions VALUES('review1','evt_ref1','re_1','pi_1','owner',2014,?,?)").run(now+3,now+5),/dedicated reconciliation/);
 for(const patch of [{invoice_id:'in_other'},{refund_id:'re_other'},{review_id:'other'},{payment_id:'pi_missing'},{reversed_base_minor:-4900,reversed_gross_minor:-5014},{reversed_tax_minor:-115,reversed_gross_minor:-2015},{reversed_gross_minor:-2013},{report_kind:'sale'},{environment:'live'},{region:'IN'},{reviewed_by:'owner'},{reviewed_by:'missing'},{refund_created_at:now+1},{refund_created_at:now+5},{reviewed_at:now+3},{report_reference:'private data with spaces'}]){
  assert.throws(()=>f.attest('1',1900,114,patch));f.held();
  assert.equal(f.count('sandbox_tax_refund_completion_evidence'),0);assert.equal(f.count('satisfaction_refund_completions'),0);assert.equal(f.count('account_restrictions'),0);
 }
});
test('missing observation, zero tax, missing isolated marker and live tax purchases cannot complete',t=>{
 const missing=setup(t);missing.fixture('1',1900,114,{observe:false});missing.install();assert.throws(()=>missing.attest());missing.held();
 const zero=setup(t);zero.fixture('1',1900,0);zero.install();assert.throws(()=>zero.attest('1',1900,0));zero.held();
 const marker=setup(t);marker.fixture();marker.install();marker.db.exec('DELETE FROM payment_sandbox_environment');assert.throws(()=>marker.attest());marker.held();
 const live=setup(t,{sandbox:false});live.fixture();live.install();assert.throws(()=>live.attest());live.held();
 assert.throws(()=>live.db.prepare("INSERT INTO satisfaction_refund_completions VALUES('review1','evt_ref1','re_1','pi_1','owner',2014,?,?)").run(now+3,now+5),/dedicated reconciliation/);
});
test('replay and duplicate receipt identifiers do not finalize another refund; evidence immutable',t=>{
 const f=setup(t);f.fixture();f.fixture('2',4900,294);f.install();f.attest();
 assert.throws(()=>f.attest());assert.throws(()=>f.attest('2',4900,294,{report_reference:'receipt_1'}));f.held('2');
 assert.throws(()=>f.db.exec("UPDATE sandbox_tax_refund_completion_evidence SET reviewed_by='admin'"));assert.throws(()=>f.db.exec('DELETE FROM sandbox_tax_refund_completion_evidence'));
 assert.equal(f.count('account_restrictions'),1);assert.equal(f.count('satisfaction_refund_completions'),1);
});
test('late billing mismatch or downstream audit failure rolls back entire completion and evidence',t=>{
 const f=setup(t);f.fixture();f.install();
 f.db.exec("UPDATE billing_accounts SET period_end=period_end+1 WHERE workspace_id='w1'");assert.throws(()=>f.attest());f.held();
 f.db.exec("UPDATE billing_accounts SET period_end=period_end-1 WHERE workspace_id='w1'");
 f.db.exec("INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code) VALUES('sandbox-tax-report-review:review1','admin','test','test','test','test')");
 assert.throws(()=>f.attest());f.held();assert.equal(f.count('sandbox_tax_refund_completion_evidence'),0);assert.equal(f.count('satisfaction_refund_completions'),0);assert.equal(f.count('account_restrictions'),0);
});
test('historical unmarked live refund completion still works; proposal does not unblock live execution of tax refunds',t=>{
 const f=setup(t,{sandbox:false});f.fixture('1',2900,0,{observe:false,taxed:false});f.install();
 f.db.prepare("INSERT INTO satisfaction_refund_completions VALUES('review1','evt_ref1','re_1','pi_1','owner',2900,?,?)").run(now+3,now+5);
 assert.equal(f.state().ledger,2900);assert.equal(f.state().billing.status,'free');
 const g=setup(t,{sandbox:false});g.fixture();g.install();
 assert.throws(()=>g.db.prepare("INSERT INTO live_refund_execution_attempts(review_id,payment_id,charge_id,amount_minor,executed_by,reserved_at,updated_at) VALUES('review1','pi_1','ch_1',2014,'admin',?,?)").run(now+3,now+3));g.held();
});
