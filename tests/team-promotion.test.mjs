import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet,onRequestPatch,onRequestDelete} from '../functions/api/team.js';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const filename of ['001_workspace','002_commercial'])sql.exec(readFileSync(new URL('../database/'+filename+'.sql',import.meta.url),'utf8'));
 sql.exec("CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER); CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER); INSERT INTO accounts(id,email) VALUES('owner','owner@example.test'),('member','member@example.test'),('admin','admin@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Test A'),('v','Test B'); INSERT INTO memberships VALUES('w','owner','owner'),('w','member','member'),('w','admin','admin'),('v','other','owner');");
 const now=Math.floor(Date.now()/1000),tokens={owner:'a'.repeat(64),member:'b'.repeat(64),admin:'c'.repeat(64),other:'d'.repeat(64)};
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES(?,?,NULL,?,?)').run(await sessionHash(token),account,now-10,now+3600);
 const DB={prepare(query){return {bind(...values){return {first:async()=>sql.prepare(query).get(...values)??null,all:async()=>({success:true,results:sql.prepare(query).all(...values)}),run:async()=>({success:true,meta:{changes:Number(sql.prepare(query).run(...values).changes)}})};}};}};
 const base={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":3,"business_plus":5}'};
 const call=(method,params,account='owner',overrides={})=>({GET:onRequestGet,PATCH:onRequestPatch,DELETE:onRequestDelete})[method]({request:new Request('https://example.test/api/team?'+new URLSearchParams(params),{method,headers:{Origin:'https://example.test',Cookie:'__Host-bc_session='+tokens[account]}}),env:{...base,...overrides}});
 const promote=(overrides={},account='owner')=>call('PATCH',{workspace:'w',account:'member',expectedRole:'member',role:'admin'},account,overrides);
 const bill=(plan,status='active',end=now+3600)=>sql.prepare("INSERT INTO billing_accounts(workspace_id,plan_key,status,period_end) VALUES('w',?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET plan_key=excluded.plan_key,status=excluded.status,period_end=excluded.period_end").run(plan,status,end);
 const roster=async(overrides={})=>(await (await call('GET',{workspace:'w'},'owner',overrides)).json()).members;
 return {sql,now,call,promote,bill,roster};
}
test('expired and ineligible plans cannot promote, while roster, demotion and removal remain available',async t=>{
 const {call,promote,bill,now,roster}=await fixture(t);
 for(const [plan,status,end] of [['professional','active',now+3600],['business','active',now-1],['business_plus','past_due',now+3600],['enterprise','active',now+3600]]){
  bill(plan,status,end);assert.equal((await promote()).status,409);assert.equal((await roster()).find(m=>m.id==='member').canPromote,false);
 }
 assert.equal((await call('PATCH',{workspace:'w',account:'admin',expectedRole:'admin',role:'member'})).status,200);
 assert.equal((await call('DELETE',{workspace:'w',account:'admin',expectedRole:'member'})).status,200);
});
test('eligible paid plan at exact active capacity permits promotion but nonowners cannot promote',async t=>{
 const {bill,promote,roster,sql,call}=await fixture(t);bill('business');
 assert.equal((await roster()).find(m=>m.id==='member').canPromote,true);
 assert.equal((await promote({},'other')).status,409);
 assert.equal((await call('GET',{workspace:'w'},'other')).status,404);
 assert.equal((await promote()).status,200);
 assert.equal(sql.prepare("SELECT role FROM memberships WHERE workspace_id='w' AND account_id='member'").get().role,'admin');
});
test('capacity reduction and missing policy prevent promotion without affecting access-reducing operations',async t=>{
 const {bill,promote,roster,call}=await fixture(t);bill('business');
 const low={CUSTOMER_TEAM_SEAT_LIMITS:'{"business":2,"business_plus":5}'};
 assert.equal((await roster(low)).find(m=>m.id==='member').canPromote,false);
 assert.equal((await promote(low)).status,409);
 const missing={CUSTOMER_TEAM_SEAT_LIMITS:undefined};
 assert.equal((await promote(missing)).status,503);
 assert.equal((await call('DELETE',{workspace:'w',account:'admin',expectedRole:'admin'},'owner',missing)).status,200);
 assert.equal((await promote(low)).status,200);
});
test('active paid cooldown on owner or target prevents promotion; unset pilot flag preserves existing behavior',async t=>{
 const {bill,promote,roster,sql,now}=await fixture(t);bill('business_plus');
 const restriction=sql.prepare("INSERT INTO account_restrictions VALUES(?,'paid_cooldown',?,?,NULL)");
 for(const account of ['owner','member']){
  restriction.run(account,now-1,now+60);
  assert.equal((await roster()).find(m=>m.id==='member').canPromote,false);
  assert.equal((await promote()).status,409);
  sql.exec('DELETE FROM account_restrictions');
 }
 bill('free');
 assert.equal((await promote({CUSTOMER_TEAM_PLAN_REQUIRED:undefined})).status,200);
});
