import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet,onRequestPost,onRequestPut} from '../functions/api/documents.js';

import {onRequestGet as getTeam,onRequestPatch as patchTeam,onRequestDelete as deleteTeam} from '../functions/api/team.js';

async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec(`
 CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER);
 CREATE TABLE accounts(id TEXT PRIMARY KEY,email TEXT);
 INSERT INTO accounts VALUES ('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test');
 CREATE TABLE memberships(account_id TEXT,workspace_id TEXT,role TEXT,PRIMARY KEY(account_id,workspace_id));
 CREATE TABLE workspace_documents(workspace_id TEXT,document_key TEXT,payload TEXT,revision INTEGER DEFAULT 1,updated_at TEXT,PRIMARY KEY(workspace_id,document_key));
 INSERT INTO memberships VALUES ('alice','a','owner'),('bob','b','owner'),('bob','a','member'),('carol','a','admin');
 INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES ('a','customers','[{"name":"Private A"}]'),('b','customers','[{"name":"Private B"}]');
 `);
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)};
 const now=Math.floor(Date.now()/1000);
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES (?,?,NULL,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}};
 const env={CUSTOMER_AUTH_ENABLED:'true',DB};
 async function request(account,workspace,key,method='GET',body){
  const req=new Request('https://example.com/api/documents?'+new URLSearchParams({workspace,key}),{method,headers:{Origin:'https://example.com',Cookie:'__Host-bc_session='+tokens[account],'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return ({GET:onRequestGet,POST:onRequestPost,PUT:onRequestPut})[method]({request:req,env});
 }
 async function team(account,workspace){return getTeam({request:new Request('https://example.com/api/team?'+new URLSearchParams({workspace}),{headers:{Cookie:'__Host-bc_session='+tokens[account]}}),env});}
 async function change(account,workspace,target,expectedRole,role,method='PATCH',origin='https://example.com'){
  const params=new URLSearchParams({workspace,account:target,expectedRole});if(role)params.set('role',role);
  const req=new Request('https://example.com/api/team?'+params,{method,headers:{Origin:origin,Cookie:'__Host-bc_session='+tokens[account]}});
  return (method==='PATCH'?patchTeam:deleteTeam)({request:req,env});
 }
 return {sql,request,team,change};
}
test('owners see only their own business documents; members cannot read restricted records',async t=>{
 const {request}=await fixture(t);
 for(const [account,workspace,name] of [['alice','a','Private A'],['bob','b','Private B'],['carol','a','Private A']]){
  const response=await request(account,workspace,'customers');
  assert.equal(response.status,200);assert.equal((await response.json()).payload[0].name,name);
 }
 assert.equal((await request('alice','b','customers')).status,404);
 assert.equal((await request('bob','a','customers')).status,404);
});
test('cross-workspace and member writes cannot create or modify documents',async t=>{
 const {request}=await fixture(t);
 for(const [account,workspace] of [['alice','b'],['bob','a']]){
  assert.equal((await request(account,workspace,'customers','PUT',{payload:{records:[]},revision:1})).status,409);
  assert.equal((await request(account,workspace,'jobs','POST',{payload:{},revision:0})).status,409);
 }
 assert.equal((await (await request('alice','a','customers')).json()).payload[0].name,'Private A');
 assert.equal((await (await request('bob','b','customers')).json()).payload[0].name,'Private B');
 assert.equal((await request('carol','a','jobs','POST',{payload:{},revision:0})).status,201);
 assert.equal((await request('alice','a','jobs','PUT',{payload:{jobs:[]},revision:1})).status,200);
 assert.equal((await request('carol','a','jobs','PUT',{payload:{},revision:1})).status,409);
});
test('membership removal and session revocation apply immediately',async t=>{
 const {sql,request}=await fixture(t);
 sql.prepare('DELETE FROM memberships WHERE account_id=? AND workspace_id=?').run('carol','a');
 assert.equal((await request('carol','a','customers')).status,404);
 assert.equal((await request('carol','a','customers','PUT',{payload:{records:[]},revision:1})).status,409);
 sql.prepare('UPDATE account_sessions SET revoked_at=? WHERE account_id=?').run(Math.floor(Date.now()/1000),'alice');
 assert.equal((await request('alice','a','customers')).status,401);
});

test('only workspace owners can view their team roster',async t=>{
 const {team,sql}=await fixture(t);
 const response=await team('alice','a');
 assert.equal(response.status,200);
 assert.deepEqual((await response.json()).members.map(m=>m.id).sort(),['alice','bob','carol']);
 assert.equal((await team('alice','b')).status,404);
 assert.equal((await team('bob','a')).status,404);
 assert.equal((await team('carol','a')).status,404);
 const other=await team('bob','b');
 assert.deepEqual((await other.json()).members.map(m=>m.id),['bob']);
 sql.prepare("UPDATE memberships SET role='member' WHERE account_id='alice' AND workspace_id='a'").run();
 assert.equal((await team('alice','a')).status,404);
});

test('only owners may change non-owner team roles; stale changes and cross-origin requests fail',async t=>{
 const {change,request}=await fixture(t);
 assert.equal((await change('carol','a','bob','member','admin')).status,409);
 assert.equal((await change('bob','a','carol','admin','member')).status,409);
 assert.equal((await change('alice','b','bob','admin','member')).status,409);
 assert.equal((await change('alice','a','alice','owner','member')).status,400);
 assert.equal((await change('alice','a','bob','member','owner')).status,400);
 assert.equal((await change('alice','a','bob','member','admin','PATCH','https://other.example')).status,403);
 assert.equal((await change('alice','a','bob','member','admin')).status,200);
 assert.equal((await request('bob','a','customers')).status,200);
 assert.equal((await change('alice','a','bob','member','admin')).status,409);
 assert.equal((await change('alice','a','bob','admin','member')).status,200);
 assert.equal((await request('bob','a','customers')).status,404);
});
test('removal revokes workspace access without deleting unrelated memberships',async t=>{
 const {change,request,team}=await fixture(t);
 assert.equal((await change('carol','a','bob','member',null,'DELETE')).status,409);
 assert.equal((await change('alice','a','alice','owner',null,'DELETE')).status,400);
 assert.equal((await change('alice','a','carol','admin',null,'DELETE')).status,200);
 assert.equal((await request('carol','a','customers')).status,404);
 assert.equal((await change('alice','a','bob','member',null,'DELETE')).status,200);
 assert.equal((await request('bob','b','customers')).status,200);
 assert.deepEqual((await (await team('alice','a')).json()).members.map(m=>m.id),['alice']);
});
