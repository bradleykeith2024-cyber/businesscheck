import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet} from '../functions/api/membership.js';

async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','002_commercial','004_admin_review','005_identity','008_sessions_rate','010_team_invitations'])sql.exec(readFileSync(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 const now=Math.floor(Date.now()/1000),period=new Date(now*1000).toISOString().slice(0,7);
 sql.exec("INSERT INTO accounts(id,email) VALUES('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test'); INSERT INTO workspaces(id,name) VALUES('w1','A'),('w2','B'); INSERT INTO memberships VALUES('w1','alice','owner'),('w1','bob','member'),('w2','carol','owner');");
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)};
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 sql.prepare("INSERT INTO billing_accounts(workspace_id,provider_customer_id,provider_subscription_id,plan_key,status,period_end) VALUES('w1','cus_private','sub_private','professional','active',?)").run(now+86400);
 sql.prepare("INSERT INTO usage_periods(workspace_id,period_key,ai_requests,search_requests,reserved_cost_micros) VALUES('w1',?,7,2,100)").run(period);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)})};}};},batch:async queries=>Promise.all(queries.map(q=>q.all()))};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_AI_POLICY:JSON.stringify({aiCostMicros:10,searchCostMicros:20,platformCeiling:10000,requestsPerMinute:10,plans:{free:{ai:5,search:0,costMicros:100},professional:{ai:50,search:10,costMicros:1000}}})};
 const call=(account='alice',workspace='w1',override={})=>onRequestGet({request:new Request('https://example.test/api/membership?'+new URLSearchParams({workspace}),{headers:account?{Cookie:'__Host-bc_session='+tokens[account]}:{}}),env:{...env,...override}});
 return {sql,call,now,period};
}
test('owner sees verified billing and usage without private provider identifiers',async t=>{
 const {call,period}=await fixture(t);const r=await call();assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');const d=await r.json();
 assert.equal(d.plan,'professional');assert.equal(d.teamSeats,2);assert.equal(d.period,period);assert.deepEqual(d.usage,{ai:7,search:2});assert.deepEqual(d.allowances,{ai:50,search:10});
 assert.equal(d.checkoutAvailable,false);assert.equal(d.portalAvailable,false);assert.equal(d.tipsAvailable,false);assert.ok(!JSON.stringify(d).includes('cus_private'));assert.ok(!JSON.stringify(d).includes('sub_private'));
});
test('anonymous, other workspace and employee requests cannot read billing',async t=>{
 const {call}=await fixture(t);assert.equal((await call(null)).status,401);assert.equal((await call('bob')).status,404);assert.equal((await call('carol')).status,404);assert.equal((await call('alice','w2')).status,404);assert.equal((await call('alice','')).status,400);
});
test('expired subscription and paid cooldown fall back to free plan',async t=>{
 const {sql,call,now}=await fixture(t);
 sql.prepare("UPDATE billing_accounts SET period_end=? WHERE workspace_id='w1'").run(now-1);
 let d=await (await call()).json();assert.equal(d.plan,'free');assert.equal(d.paidThrough,null);assert.deepEqual(d.allowances,{ai:5,search:0});
 sql.prepare("UPDATE billing_accounts SET period_end=? WHERE workspace_id='w1'").run(now+86400);
 sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at,ends_at) VALUES('r1','alice','paid_cooldown','satisfaction_refund','admin',?,?)").run(now-1,now+86400);
 d=await (await call()).json();assert.equal(d.plan,'free');assert.equal(d.paidRestricted,true);
});
test('permanent restrictions and disabled authentication deny membership access',async t=>{
 const {sql,call,now}=await fixture(t);
 assert.equal((await call('alice','w1',{CUSTOMER_AUTH_ENABLED:'false'})).status,503);
 sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at) VALUES('r2','alice','permanent','confirmed_fraud','admin',?)").run(now-1);
 assert.equal((await call()).status,401);
});
test('missing usage configuration never invents allowances and new business has zero recorded usage',async t=>{
 const {call}=await fixture(t);const d=await (await call('carol','w2',{CUSTOMER_AI_POLICY:'invalid'})).json();assert.equal(d.plan,'free');assert.deepEqual(d.usage,{ai:0,search:0});assert.equal(d.allowances,null);
});

test('owner sees recorded usage remaining, UTC reset and disabled AI status',async t=>{
 const {call,now}=await fixture(t);const d=await (await call()).json(),utc=new Date(now*1000);
 assert.deepEqual(d.remaining,{ai:43,search:8});
 assert.equal(d.usageResetAt,Date.UTC(utc.getUTCFullYear(),utc.getUTCMonth()+1,1)/1000);
 assert.equal(d.aiServiceEnabled,false);
 assert.deepEqual(d.teamCapacity,{pending:0,limit:null,remaining:null,state:'not_enforced'});
});
test('seat summary uses the actual configured plan, includes owner and pending invitations only',async t=>{
 const {call,sql,now}=await fixture(t);
 sql.exec("UPDATE billing_accounts SET plan_key='business' WHERE workspace_id='w1'");
 const row=sql.prepare("INSERT INTO team_invitations(id,workspace_id,email,invited_by,created_at,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?)");
 row.run('open','w1','test1@example.test','alice',now-60,now+3600,null);
 row.run('expired','w1','test2@example.test','alice',now-60,now-1,null);
 row.run('revoked','w1','test3@example.test','alice',now-60,now+3600,now-1);
 row.run('other','w2','test4@example.test','carol',now-60,now+3600,null);
 const config={CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":5,"business_plus":20}'};
 const d=await (await call('alice','w1',config)).json();
 assert.equal(d.teamSeats,2);assert.deepEqual(d.teamCapacity,{pending:1,limit:5,remaining:2,state:'limited'});
 assert.ok(!JSON.stringify(d).includes('test1@example.test'));assert.ok(!JSON.stringify(d).includes('test4@example.test'));
 assert.equal((await call('carol','w1',config)).status,404);
 sql.exec("UPDATE billing_accounts SET plan_key='professional' WHERE workspace_id='w1'");
 assert.deepEqual((await (await call('alice','w1',config)).json()).teamCapacity,{pending:1,limit:null,remaining:null,state:'plan_not_eligible'});
});
test('invalid seat configuration is explicit and over-cap remaining never becomes negative',async t=>{
 const {call,sql}=await fixture(t);
 sql.exec("UPDATE billing_accounts SET plan_key='business' WHERE workspace_id='w1'");
 let d=await (await call('alice','w1',{CUSTOMER_TEAM_PLAN_REQUIRED:'true'})).json();
 assert.deepEqual(d.teamCapacity,{pending:0,limit:null,remaining:null,state:'unconfigured'});
 d=await (await call('alice','w1',{CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":1,"business_plus":2}'})).json();
 assert.deepEqual(d.teamCapacity,{pending:0,limit:1,remaining:0,state:'limited'});
});

test('enabled but incomplete AI policy does not advertise allowances or availability',async t=>{
 const {call}=await fixture(t);
 for(const CUSTOMER_AI_POLICY of ['invalid',JSON.stringify({plans:{free:{ai:5,search:0,costMicros:100}}}), JSON.stringify({aiCostMicros:10,searchCostMicros:20,platformCeiling:10000,requestsPerMinute:10,plans:{free:{ai:5,search:0,costMicros:100},business:{ai:-1,search:0,costMicros:100}}})]){
  const r=await call('alice','w1',{CUSTOMER_AI_ENABLED:'true',CUSTOMER_AI_POLICY});
  assert.equal(r.status,200);
  const d=await r.json();
  assert.equal(d.plan,'professional');
  assert.deepEqual(d.usage,{ai:7,search:2});
  assert.equal(d.allowances,null);assert.equal(d.remaining,null);assert.equal(d.aiServiceEnabled,null);
 }
});
test('valid AI policy with enabled flag reports configured availability',async t=>{
 const {call}=await fixture(t);
 const d=await (await call('alice','w1',{CUSTOMER_AI_ENABLED:'true'})).json();
 assert.equal(d.aiServiceEnabled,true);assert.deepEqual(d.allowances,{ai:50,search:10});
});
