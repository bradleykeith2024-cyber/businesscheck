import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {emptyGrowth} from '../growth-engine.js';
import {runStagingReviews,reviewTargets} from '../server-preparation/autopilot-review.js';
import worker from '../workers/autopilot-staging-worker.js';
const time=Date.parse('2026-12-23T12:00:00Z'),origin='https://businesscheck-staging.pages.dev';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(readFileSync(new URL('../database/001_workspace.sql',import.meta.url),'utf8'));
 sql.exec("CREATE TABLE payment_sandbox_environment(id INTEGER PRIMARY KEY,origin TEXT,purpose TEXT); INSERT INTO payment_sandbox_environment VALUES(1,'"+origin+"','isolated_test_only'); INSERT INTO accounts(id,email) VALUES ('owner','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES ('w','Fictional service'),('otherw','Another fictional service'); INSERT INTO memberships VALUES('w','owner','owner'),('otherw','other','owner');");
 const insert=sql.prepare("INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES(?, 'growth', ?)");
 insert.run('w',JSON.stringify({...emptyGrowth(),autopilot:true,scheduledReview:true}));insert.run('otherw',JSON.stringify({...emptyGrowth(),autopilot:true,scheduledReview:true}));
 const db={prepare(query){return {bind(...args){return {async first(){return sql.prepare(query).get(...args)??null;},async run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}};}};}};}};
 const env={DB:db,PAYMENT_SANDBOX_ORIGIN:origin,AUTOPILOT_STAGING_TARGETS:JSON.stringify([{workspace:'w',owner:'owner'}]),AUTOPILOT_STAGING_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["owner@example.test"]'};
 const read=(w='w')=>{const r=sql.prepare("SELECT revision,payload FROM workspace_documents WHERE workspace_id=? AND document_key='growth'").get(w);return {...r,payload:JSON.parse(r.payload)};};
 return {sql,env,read};
}
test('bounded staging review persists once per UTC day, never changes tasks or other tenants',async()=>{
 const {sql,env,read}=fixture();try{
  assert.equal((await runStagingReviews(env,time,time)).reviewed,1);
  assert.equal(read().revision,2);assert.equal(read().payload.reviews[0].day,'2026-12-23');
  assert.equal(read().payload.reviews[0].score,null);assert.deepEqual(read().payload.tasks,[]);
  assert.equal((await runStagingReviews(env,time,time)).skipped,1);assert.equal(read().revision,2);assert.equal(read('otherw').revision,1);
  assert.equal((await runStagingReviews(env,time+86400000,time+86400000)).reviewed,1);
 }finally{sql.close();}
});
test('fails closed for kill switch, wrong origin/marker, optional services or stale scheduler',async()=>{
 const {sql,env,read}=fixture();try{
  for(const flags of [{AUTOPILOT_STAGING_ENABLED:'false'},{PAYMENT_SANDBOX_ORIGIN:'https://businesscheckai.com'},{CUSTOMER_AI_ENABLED:'true'},{WEBSITE_LEADS_ENABLED:'true'},{CUSTOMER_EXTERNAL_PILOT_ENABLED:'true'},{PAYMENT_SANDBOX_ENABLED:'true'},{REFUND_RESERVE_SANDBOX_ENABLED:'true'}])assert.equal((await runStagingReviews({...env,...flags},time,time)).enabled,false);
  assert.equal((await runStagingReviews(env,time,time+86400000)).enabled,false);
  sql.exec('DELETE FROM payment_sandbox_environment');assert.equal((await runStagingReviews(env,time,time)).enabled,false);assert.equal(read().revision,1);
 }finally{sql.close();}
});
test('rejects mismatched owner, non-internal account, overlarge list, duplicate targets, and paused workspace',async()=>{
 const {sql,env,read}=fixture();try{
  for(const target of [{workspace:'otherw',owner:'owner'},{workspace:'otherw',owner:'other'}]){
   assert.equal((await runStagingReviews({...env,AUTOPILOT_STAGING_TARGETS:JSON.stringify([target])},time,time)).skipped,1);
  }
  assert.equal(reviewTargets(JSON.stringify(Array(4).fill({workspace:'w',owner:'owner'}))),null);
  assert.equal(reviewTargets(JSON.stringify(Array(2).fill({workspace:'w',owner:'owner'}))),null);
  sql.prepare("UPDATE workspace_documents SET payload=? WHERE workspace_id='w'").run(JSON.stringify({...emptyGrowth(),autopilot:true}));
  assert.equal((await runStagingReviews(env,time,time)).skipped,1);
  sql.prepare("UPDATE workspace_documents SET payload=? WHERE workspace_id='w'").run(JSON.stringify(emptyGrowth()));
  assert.equal((await runStagingReviews(env,time,time)).skipped,1);
  assert.equal(read().revision,1);assert.equal(read('otherw').revision,1);
  assert.equal(typeof worker.fetch,'undefined');
 }finally{sql.close();}
});
test('concurrent runs use owner-scoped compare-and-swap',async()=>{
 const {sql,env,read}=fixture();try{
  const result=await Promise.all([runStagingReviews(env,time,time),runStagingReviews(env,time,time)]);
  assert.equal(result.reduce((sum,r)=>sum+r.reviewed,0),1);
  assert.equal(read().revision,2);assert.equal(read().payload.reviews.length,1);
 }finally{sql.close();}
});
