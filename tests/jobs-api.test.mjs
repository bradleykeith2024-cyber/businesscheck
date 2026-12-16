import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet,onRequestPost,onRequestPatch,onRequestPut} from '../functions/api/jobs.js';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','011_scheduled_jobs'])sql.exec(readFileSync(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 sql.exec(`CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER);
 INSERT INTO accounts(id,email) VALUES ('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test');
 INSERT INTO workspaces(id,name) VALUES ('a','Business A'),('b','Business B');
 INSERT INTO memberships VALUES ('a','alice','owner'),('a','bob','member'),('b','carol','owner');`);
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)},now=Math.floor(Date.now()/1000);
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES (?,?,NULL,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}};
 async function call(account,workspace,method='GET',body,params={},origin='https://example.com'){
  const request=new Request('https://example.com/api/jobs?'+new URLSearchParams({workspace,...params}),{method,headers:{Cookie:'__Host-bc_session='+tokens[account],Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return ({GET:onRequestGet,POST:onRequestPost,PATCH:onRequestPatch,PUT:onRequestPut})[method]({request,env:{DB,CUSTOMER_AUTH_ENABLED:'true'}});
 }
 async function create(assigned_account_id=null){const r=await call('alice','a','POST',{title:'Service visit',scheduled_date:'2026-12-20',assigned_account_id});assert.equal(r.status,201);return (await r.json()).id;}
 return {sql,call,create};
}
test('owners schedule jobs and employees see only their own assignments',async t=>{
 const {call,create}=await fixture(t);
 const id=await create('bob');await create();
 assert.equal((await (await call('alice','a')).json()).jobs.length,2);
 assert.deepEqual((await (await call('bob','a')).json()).jobs.map(j=>j.id),[id]);
 assert.deepEqual((await (await call('carol','a')).json()).jobs,[]);
 assert.equal((await call('bob','a','POST',{title:'Unauthorized',scheduled_date:'2026-12-20'})).status,409);
 assert.equal((await call('alice','a','POST',{title:'Outside assignment',scheduled_date:'2026-12-20',assigned_account_id:'carol'})).status,409);
 assert.equal((await call('alice','a','POST',{title:'Invalid date',scheduled_date:'2026-02-30'})).status,400);
});
test('employees may start and complete their own jobs, but not cancel or skip steps',async t=>{
 const {call,create}=await fixture(t);const id=await create('bob');
 const patch=(account,status,revision,workspace='a',origin='https://example.com')=>call(account,workspace,'PATCH',undefined,{id,status,revision},origin);
 assert.equal((await patch('bob','completed',1)).status,409);
 assert.equal((await patch('bob','cancelled',1)).status,409);
 assert.equal((await patch('carol','in_progress',1)).status,409);
 assert.equal((await patch('bob','in_progress',1,'a','https://other.example')).status,403);
 assert.equal((await patch('bob','in_progress',1)).status,200);
 assert.equal((await patch('bob','completed',1)).status,409);
 assert.equal((await patch('bob','completed',2)).status,200);
 assert.equal((await patch('alice','scheduled',3)).status,200);
});
test('removing employee membership clears job assignments and revokes access',async t=>{
 const {sql,call,create}=await fixture(t);const id=await create('bob');
 sql.prepare("DELETE FROM memberships WHERE workspace_id='a' AND account_id='bob'").run();
 const job=(await (await call('alice','a')).json()).jobs.find(j=>j.id===id);
 assert.equal(job.assigned_account_id,null);assert.equal(job.revision,2);
 assert.deepEqual((await (await call('bob','a')).json()).jobs,[]);
 assert.equal((await call('bob','a','PATCH',undefined,{id,status:'in_progress',revision:2})).status,409);
});

test('only managers edit active jobs and only owners change assignments',async t=>{
 const {sql,call,create}=await fixture(t);const id=await create('bob');
 const body={title:'Rescheduled service',scheduled_date:'2026-12-23',location:'Site A',instructions:'Bring tools'};
 const edit=(account,revision,data=body,workspace='a',origin='https://example.com')=>call(account,workspace,'PUT',data,{id,revision},origin);
 assert.equal((await edit('bob',1)).status,409);
 assert.equal((await edit('carol',1)).status,409);
 assert.equal((await edit('alice',1,body,'a','https://other.example')).status,403);
 assert.equal((await edit('alice',1,{...body,assigned_account_id:'carol'})).status,409);
 assert.equal((await edit('alice',1,{...body,scheduled_date:'2026-02-30'})).status,400);
 sql.prepare("UPDATE memberships SET role='admin' WHERE workspace_id='a' AND account_id='bob'").run();
 assert.equal((await edit('bob',1,{...body,assigned_account_id:null})).status,409);
 assert.equal((await edit('bob',1)).status,200);
 assert.equal(sql.prepare('SELECT assigned_account_id FROM scheduled_jobs WHERE id=?').get(id).assigned_account_id,'bob');
 assert.equal((await edit('alice',1)).status,409);
 assert.equal((await edit('alice',2,{...body,assigned_account_id:null})).status,200);
 const job=sql.prepare('SELECT * FROM scheduled_jobs WHERE id=?').get(id);
 assert.equal(job.scheduled_date,'2026-12-23');assert.equal(job.assigned_account_id,null);assert.equal(job.revision,3);
 assert.equal((await call('alice','a','PATCH',undefined,{id,revision:3,status:'completed'})).status,200);
 assert.equal((await edit('alice',4)).status,409);
});
