// Real local D1 schema-only installer test. Provider inventory/bookmark are explicitly simulated.
// No remote binding, actual account/customer, or Stripe call.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {MIGRATIONS,STAGING_NAME} from '../scripts/staging-upgrade-034.mjs';
import {reviewedDdl,planStagingCompletion,installStagingCompletion,CONFIRMATION} from '../scripts/staging-tax-completion-installer.mjs';
import {taxCompletionSchemaVerified} from '../server-preparation/stripe-tax-sandbox-completion.js';
const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install));
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-staging-tax-installer-')),config=join(dir,'wrangler.json'),state=join(dir,'state');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(CF_|CLOUDFLARE_)/i.test(k)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
const fakeId='00000000-0000-4000-8000-000000000071',fakeProduction='00000000-0000-4000-8000-000000000072';
const now=1800000000;
let platform;
try{
 const source=fileURLToPath(new URL('../database/',import.meta.url));mkdirSync(join(dir,'database'));
 for(const f of MIGRATIONS)copyFileSync(join(source,f),join(dir,'database',f));
 writeFileSync(config,JSON.stringify({name:'bc-disposable-staging-tax-installer',compatibility_date:'2025-11-01',d1_databases:[{binding:'DB',database_name:'fictional-staging-tax-installer',database_id:fakeId,migrations_dir:'database'}]}));
 execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});
 platform=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});
 const db=platform.env.DB;
 async function q(sql,...args){const r=await db.prepare(sql).bind(...args).all();assert.equal(r.success,true);return r.results;}
 const batch=await db.batch(reviewedDdl('stripe-tax-ledger-proposal.sql').map(s=>db.prepare(s)));
 assert.ok(batch.every(r=>r.success));
 await q("INSERT INTO payment_sandbox_environment VALUES(1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 await q("INSERT INTO accounts(id,email) VALUES('fixture-owner','owner@example.test'),('fixture-reviewer','reviewer@example.test')");
 await q("INSERT INTO workspaces(id,name) VALUES('a','Fictional A'),('b','Fictional B')");
 await q("INSERT INTO memberships VALUES('a','fixture-owner','owner'),('b','fixture-owner','owner')");
 for(const [i,plan,base,tax] of [['a','business',1900,114],['b','business_plus',4900,294]]){
  await q("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) VALUES(?,?,'fixture-owner',?,?,?, ?,?)",'attempt-'+i,i,plan,'price_'+i,base,now,now);
  await q("INSERT INTO checkout_tax_modes VALUES(?,'sandbox','stripe_automatic_exclusive')",'attempt-'+i);
  await q("UPDATE checkout_attempts SET state='open',provider_session_id=? WHERE id=?",'cs_test_fixture_'+i,'attempt-'+i);
  await q("INSERT INTO subscription_tax_payments VALUES(?,?,?,?,?,?,'initial',?,?,?,'USD','US','KY','[\"standard_rated\"]',NULL,?,?,?)",'pi_fixture_'+i,'evt_paid_'+i,'in_fixture_'+i,'attempt-'+i,'cus_fixture_'+i,'sub_fixture_'+i,base,tax,base+tax,now+2592000,now,now);
  await q("INSERT INTO customer_refund_requests VALUES(?,?,'fixture-owner',?,'satisfaction',?)",'review-'+i,i,'pi_fixture_'+i,now+1);
  await q("INSERT INTO satisfaction_refund_approvals VALUES(?,'fixture-reviewer',?,?)",'review-'+i,now+1,now+2);
  await q("INSERT INTO sandbox_tax_refund_observations VALUES(?,?,?,?,?,?,?,?,?)",'pi_fixture_'+i,'review-'+i,'in_fixture_'+i,'re_fixture_'+i,'evt_refund_'+i,base,tax,base+tax,now+3);
 }
 assert.equal(await taxCompletionSchemaVerified(db),false);
 async function snapshot(){
  const objects=await q("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name");
  const data={};
  for(const {name,type} of objects)if(type==='table'){
   assert.match(name,/^[a-z_][a-z0-9_]*$/i);
   data[name]=(await q('SELECT * FROM '+name)).map(x=>JSON.stringify(x)).sort();
  }
  return {objects,data};
 }
 const before=await snapshot(),baseAdapter={db,bindingId:fakeId,list:async()=>[{name:STAGING_NAME,uuid:fakeId},{name:'businesscheck-production',uuid:fakeProduction}],bookmark:async()=> '00000001-00000002-00004e2f-00000000000000000000000000000000'};
 const opts={dbId:fakeId,adapter:baseAdapter,now:()=>1000*(now+5)};
 const plan=await planStagingCompletion(opts);
 assert.match(plan.digest,/^[a-f0-9]{64}$/);
 assert.deepEqual(await snapshot(),before);
 await assert.rejects(planStagingCompletion({...opts,dbId:fakeProduction}),/binding ID/);
 await assert.rejects(planStagingCompletion({...opts,adapter:{...baseAdapter,bookmark:async()=>null}}),/bookmark/);
 const apply={...opts,confirmation:CONFIRMATION,quietWindowVerified:true,planDigest:plan.digest};
 await assert.rejects(installStagingCompletion({...apply,quietWindowVerified:false}),/quiet window/);
 await assert.rejects(installStagingCompletion({...apply,planDigest:'0'.repeat(64)}),/Preflight changed/);
 // Change a row count between plan and apply, demonstrate rejection, then restore the fictional fixture.
 await q("INSERT INTO accounts(id,email) VALUES('changed','changed@example.test')");
 await assert.rejects(installStagingCompletion(apply),/Preflight changed/);
 await q("DELETE FROM accounts WHERE id='changed'");
 assert.deepEqual(await snapshot(),before);
 // Failure inside the actual D1 batch must roll back ALL DDL, including a replaced guard.
 const faultDb={prepare:(...a)=>db.prepare(...a),batch:stmts=>db.batch([...stmts,db.prepare('CREATE TABLE payment_ledger(impossible INTEGER)')])};
 await assert.rejects(installStagingCompletion({...apply,adapter:{...baseAdapter,db:faultDb}}),/batch failed or response uncertain/);
 assert.deepEqual(await snapshot(),before);
 assert.deepEqual(await installStagingCompletion(apply),{installed:true,digest:plan.digest,rowsChanged:false});
 const after=await snapshot();
 assert.deepEqual(after.data,{...before.data,sandbox_tax_refund_completion_evidence:[]});
 assert.equal(await taxCompletionSchemaVerified(db),true);
 assert.deepEqual(await q("SELECT review_id FROM satisfaction_refund_approvals ORDER BY review_id"),[{review_id:'review-a'},{review_id:'review-b'}]);
 assert.deepEqual(await q("SELECT status FROM refund_reviews ORDER BY id"),[{status:'approved'},{status:'approved'}]);
 assert.deepEqual(await q("SELECT SUM(refunded_minor) AS total FROM payment_ledger"),[{total:0}]);
 assert.deepEqual(await q("SELECT * FROM account_restrictions"),[]);
 assert.deepEqual(await q("SELECT * FROM satisfaction_refund_completions"),[]);
 assert.deepEqual(await q('PRAGMA foreign_key_check'),[]);
 await assert.rejects(installStagingCompletion(apply),/inventory/);
 assert.deepEqual(await snapshot(),after);
 console.log('PASS: exact populated 034 staging-only schema install on disposable D1; plan read-only, wrong identity/recovery/stale plan denied, actual DDL failure atomic rollback, no receipt/refund/entitlement mutation, repeat denied. Fake inventory/bookmark, no remote calls.');
}finally{if(platform)await platform.dispose();rmSync(dir,{recursive:true,force:true});}
