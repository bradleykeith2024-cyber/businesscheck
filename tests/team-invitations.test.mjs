import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet,onRequestPost,onRequestDelete} from '../functions/api/team-invitations.js';

async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','005_identity','010_team_invitations'])sql.exec(readFileSync(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 sql.exec(`CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER);
 INSERT INTO accounts(id,email) VALUES ('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test');
 INSERT INTO account_identities VALUES ('issuer','alice','alice'),('issuer','bob','bob');
 INSERT INTO workspaces(id,name) VALUES ('a','Business A'),('b','Business B');
 INSERT INTO memberships VALUES ('a','alice','owner'),('b','bob','owner');`);
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)},now=Math.floor(Date.now()/1000);
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES (?,?,NULL,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}};
 async function call(account,params={},method='GET',body,origin='https://example.com'){
  const request=new Request('https://example.com/api/team-invitations?'+new URLSearchParams(params),{method,headers:{Cookie:'__Host-bc_session='+tokens[account],Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return ({GET:onRequestGet,POST:onRequestPost,DELETE:onRequestDelete})[method]({request,env:{DB,CUSTOMER_AUTH_ENABLED:'true'}});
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
