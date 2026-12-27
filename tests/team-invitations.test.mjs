import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {acceptTeamInvitation} from '../team-invitations.js';
import {onRequestGet,onRequestPost,onRequestDelete} from '../functions/api/team-invitations.js';

async function fixture(t,{d1TriggerChanges=false}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','002_commercial','005_identity','010_team_invitations'])sql.exec(readFileSync(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 sql.exec(`CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER);
 INSERT INTO accounts(id,email) VALUES ('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test');
 INSERT INTO account_identities VALUES ('issuer','alice','alice'),('issuer','bob','bob');
 INSERT INTO workspaces(id,name) VALUES ('a','Business A'),('b','Business B');
 INSERT INTO memberships VALUES ('a','alice','owner'),('b','bob','owner');`);
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)},now=Math.floor(Date.now()/1000);
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES (?,?,NULL,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>{const before=sql.prepare('SELECT total_changes() AS n').get().n,results=sql.prepare(query).all(...args);return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};},run:async()=>{const before=sql.prepare('SELECT total_changes() AS n').get().n,result=sql.prepare(query).run(...args);return {meta:{changes:d1TriggerChanges?sql.prepare('SELECT total_changes() AS n').get().n-before:Number(result.changes)}};}};}};}};
 async function call(account,params={},method='GET',body,origin='https://example.com',config={}){
  const request=new Request('https://example.com/api/team-invitations?'+new URLSearchParams(params),{method,headers:{Cookie:'__Host-bc_session='+tokens[account],Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return ({GET:onRequestGet,POST:onRequestPost,DELETE:onRequestDelete})[method]({request,env:{DB,CUSTOMER_AUTH_ENABLED:'true',...config}});
 }
 async function invite(email='bob@example.test'){const response=await call('alice',{action:'invite',workspace:'a'},'POST',{email});assert.equal(response.status,201);return (await response.json()).id;}
 return {sql,call,invite,now};
}
test('only owners can invite and invitations are visible only to the matching verified account',async t=>{
 const {call,invite}=await fixture(t);
 assert.equal((await call('bob',{action:'invite',workspace:'a'},'POST',{email:'carol@example.test'})).status,409);
 const id=await invite('BOB@example.test');
 assert.equal((await call('alice',{action:'invite',workspace:'a'},'POST',{email:'bob@example.test'})).status,409);
 assert.equal((await (await call('bob')).json()).invitations[0].id,id);
 assert.deepEqual((await (await call('carol')).json()).invitations,[]);
 assert.deepEqual((await (await call('bob',{workspace:'a'})).json()).invitations,[]);
 assert.equal((await call('carol',{action:'accept',id},'POST')).status,409);
});
test('acceptance is one-time and grants member only, without changing other memberships',async t=>{
 const {call,invite,sql}=await fixture(t);const id=await invite();
 assert.equal((await call('bob',{action:'accept',id},'POST')).status,200);
 assert.equal(sql.prepare("SELECT role FROM memberships WHERE workspace_id='a' AND account_id='bob'").get().role,'member');
 assert.equal(sql.prepare("SELECT role FROM memberships WHERE workspace_id='b' AND account_id='bob'").get().role,'owner');
 assert.equal((await call('bob',{action:'accept',id},'POST')).status,409);
 assert.deepEqual((await (await call('bob')).json()).invitations,[]);
});
test('revocation, expiry, unverified email and cross-origin writes fail closed',async t=>{
 const {call,invite,sql,now}=await fixture(t);const id=await invite();
 assert.equal((await call('bob',{id,workspace:'a'},'DELETE')).status,409);
 assert.equal((await call('bob',{action:'accept',id},'POST',undefined,'https://other.example')).status,403);
 assert.equal((await call('alice',{id,workspace:'a'},'DELETE')).status,200);
 assert.equal((await call('bob',{action:'accept',id},'POST')).status,409);
 const expired=await invite();sql.prepare('UPDATE team_invitations SET created_at=?,expires_at=? WHERE id=?').run(now-100,now-1,expired);
 assert.equal((await call('bob',{action:'accept',id:expired},'POST')).status,409);
 const unverified=await invite('carol@example.test');
 assert.equal((await call('carol',{action:'accept',id:unverified},'POST')).status,409);
});
test('an invitation cannot be accepted after its issuer loses ownership',async t=>{
 const {call,invite,sql}=await fixture(t);const id=await invite();
 sql.prepare("UPDATE memberships SET role='admin' WHERE workspace_id='a' AND account_id='alice'").run();
 assert.equal((await call('bob',{action:'accept',id},'POST')).status,409);
});

const planGate={CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:JSON.stringify({business:5,business_plus:20})};
const send=(call,email='bob@example.test',workspace='a')=>call('alice',{action:'invite',workspace},'POST',{email},'https://example.com',planGate);
const accept=(call,id)=>call('bob',{action:'accept',id},'POST',undefined,'https://example.com',planGate);
const bill=(sql,plan,status,end,workspace='a')=>sql.prepare("INSERT INTO billing_accounts(workspace_id,plan_key,status,period_end) VALUES(?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET plan_key=excluded.plan_key,status=excluded.status,period_end=excluded.period_end").run(workspace,plan,status,end);
test('team plan gate denies free, professional, expired or unsupported plans without creating records',async t=>{
 const {call,sql,now}=await fixture(t);
 assert.equal((await send(call)).status,409);
 for(const [plan,status,end] of [['free','active',now+3600],['professional','active',now+3600],['business','active',now-1],['business_plus','past_due',now+3600],['enterprise','active',now+3600],['unknown','active',now+3600]]){
  bill(sql,plan,status,end);
  assert.equal((await send(call)).status,409);
 }
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM team_invitations').get().n,0);
});
test('eligible paid team plan permits invitation and acceptance but owner authority is still required',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business','active',now+3600);
 bill(sql,'business_plus','active',now+3600,'b');
 assert.equal((await send(call,'carol@example.test','b')).status,409);
 const response=await send(call);assert.equal(response.status,201);
 const {id}=await response.json();
 assert.equal((await accept(call,id)).status,200);
 assert.equal(sql.prepare("SELECT role FROM memberships WHERE workspace_id='a' AND account_id='bob'").get().role,'member');
});
test('plan downgrade blocks outstanding invitation acceptance; cancellation remains available',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business_plus','active',now+3600);
 const response=await send(call);assert.equal(response.status,201);const {id}=await response.json();
 bill(sql,'professional','active',now+3600);
 assert.equal((await accept(call,id)).status,409);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM memberships WHERE workspace_id='a' AND account_id='bob'").get().n,0);
 const cancel=await call('alice',{id,workspace:'a'},'DELETE',undefined,'https://example.com',planGate);assert.equal(cancel.status,200);
});
test('paid cooldown prevents invite and acceptance even with eligible workspace billing',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business','active',now+3600);
 sql.prepare("INSERT INTO account_restrictions VALUES ('alice','paid_cooldown',?,?,NULL)").run(now-1,now+3600);
 assert.equal((await send(call)).status,409);
 sql.exec("DELETE FROM account_restrictions");
 const response=await send(call);assert.equal(response.status,201);const {id}=await response.json();
 sql.prepare("INSERT INTO account_restrictions VALUES ('bob','paid_cooldown',?,?,NULL)").run(now-1,now+3600);
 assert.equal((await accept(call,id)).status,409);
 sql.exec("DELETE FROM account_restrictions");
 sql.prepare("INSERT INTO account_restrictions VALUES ('alice','permanent',?,NULL,NULL)").run(now-1);
 assert.equal((await accept(call,id)).status,409);
});

test('missing or malformed seat limits fail closed when plan enforcement is enabled',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business','active',now+3600);
 for(const raw of [undefined,'{}','{"business":2,"business_plus":0}','{"business":2.5,"business_plus":3}','{"business":2,"business_plus":3,"enterprise":10}','{"business":1001,"business_plus":3}']){
  const config={...planGate,CUSTOMER_TEAM_SEAT_LIMITS:raw};
  assert.equal((await call('alice',{action:'invite',workspace:'a'},'POST',{email:'bob@example.test'},'https://example.com',config)).status,503);
 }
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM team_invitations').get().n,0);
});
test('pending invitation reserves capacity; cancellation releases it; owner counts as a seat',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business','active',now+3600);
 const config={...planGate,CUSTOMER_TEAM_SEAT_LIMITS:'{"business":2,"business_plus":3}'};
 const create=email=>call('alice',{action:'invite',workspace:'a'},'POST',{email},'https://example.com',config);
 const first=await create('bob@example.test');assert.equal(first.status,201);const {id}=await first.json();
 assert.equal((await create('carol@example.test')).status,409);
 assert.equal((await call('alice',{id,workspace:'a'},'DELETE',undefined,'https://example.com',config)).status,200);
 assert.equal((await create('carol@example.test')).status,201);
});
test('expired invitations release reserved seat capacity',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business','active',now+3600);
 const config={...planGate,CUSTOMER_TEAM_SEAT_LIMITS:'{"business":2,"business_plus":3}'};
 const create=email=>call('alice',{action:'invite',workspace:'a'},'POST',{email},'https://example.com',config);
 const first=await create('bob@example.test');const {id}=await first.json();
 sql.prepare('UPDATE team_invitations SET created_at=?,expires_at=? WHERE id=?').run(now-100,now-1,id);
 assert.equal((await create('carol@example.test')).status,201);
});
test('acceptance rechecks current capacity without double-counting its pending invitation',async t=>{
 const {call,sql,now}=await fixture(t);
 bill(sql,'business_plus','active',now+3600);
 const config={...planGate,CUSTOMER_TEAM_SEAT_LIMITS:'{"business":2,"business_plus":3}'};
 const create=email=>call('alice',{action:'invite',workspace:'a'},'POST',{email},'https://example.com',config);
 const first=await create('bob@example.test');assert.equal(first.status,201);const {id}=await first.json();
 assert.equal((await create('carol@example.test')).status,201);
 sql.exec("INSERT INTO account_identities VALUES ('issuer','carol','carol')");
 const second=sql.prepare("SELECT id FROM team_invitations WHERE email='carol@example.test'").get().id;
 bill(sql,'business','active',now+3600);
 assert.equal((await call('bob',{action:'accept',id},'POST',undefined,'https://example.com',config)).status,200);
 assert.equal((await call('carol',{action:'accept',id:second},'POST',undefined,'https://example.com',config)).status,409);
 assert.equal(sql.prepare("SELECT count(*) AS n FROM memberships WHERE workspace_id='a'").get().n,2);
 assert.equal(sql.prepare('SELECT accepted_at FROM team_invitations WHERE id=?').get(second).accepted_at,null);
});

test('acceptance confirms the returned invitation despite D1 trigger-inclusive change metadata',async t=>{
 const {call,invite,sql}=await fixture(t,{d1TriggerChanges:true});const id=await invite();
 const response=await call('bob',{action:'accept',id},'POST');
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{accepted:true});
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM memberships WHERE workspace_id='a' AND account_id='bob' AND role='member'").get().n,1);
 assert.equal((await call('bob',{action:'accept',id},'POST')).status,409);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM memberships WHERE workspace_id='a' AND account_id='bob'").get().n,1);
});

test('client submits acceptance exactly once and distinguishes confirmed from uncertain acknowledgements',async()=>{
 for(const item of [{response:{accepted:true},expected:'confirmed'},{response:{accepted:false},expected:'uncertain'},{response:{},expected:'uncertain'},{response:null,expected:'uncertain'},{error:true,expected:'uncertain'}]){
  let requests=0;
  const outcome=await acceptTeamInvitation('fictional-invitation',async(path,options)=>{
   requests++;assert.equal(path,'team-invitations?action=accept&id=fictional-invitation');assert.deepEqual(options,{method:'POST'});
   if(item.error)throw Error('Lost response');
   return item.response;
  });
  assert.equal(outcome,item.expected);assert.equal(requests,1);
 }
});
