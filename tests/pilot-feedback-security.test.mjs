import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {onRequestGet as get,onRequestPost as post} from '../functions/api/pilot-feedback.js';
import {sessionHash} from '../server-preparation/sessions.js';
const origin='https://pilot.example.test', tokens={a:'a'.repeat(64),b:'b'.repeat(64),m:'c'.repeat(64)};
const valid={action:'submit',consent:true,profile_completed:true,customer_test_completed:true,quote_test_completed:true,job_test_completed:true,ease:4,return_intent:'yes',payment_interest:'maybe',blocker:'none'};
async function setup(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec(`CREATE TABLE account_sessions(token_hash TEXT,account_id TEXT,created_at INTEGER,expires_at INTEGER,revoked_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,revoked_at INTEGER,starts_at INTEGER);
 CREATE TABLE memberships(workspace_id TEXT,account_id TEXT,role TEXT);
 CREATE TABLE pilot_feedback(workspace_id TEXT PRIMARY KEY,profile_completed INTEGER,customer_test_completed INTEGER,quote_test_completed INTEGER,job_test_completed INTEGER,ease INTEGER,return_intent TEXT,payment_interest TEXT,blocker TEXT,updated_at INTEGER);
 INSERT INTO memberships VALUES ('wa','a','owner'),('wb','b','owner'),('wa','m','member');`);
 const now=Math.floor(Date.now()/1000);
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES(?,?,?,?,NULL)').run(await sessionHash(token),id,now-10,now+600);
 let removeOnDelete=false;
 const DB={prepare(query){return {bind(...args){return {
 first:async()=>sql.prepare(query).get(...args),
 all:async()=>({success:true,results:sql.prepare(query).all(...args)}),
 run:async()=>{if(removeOnDelete&&query.startsWith('DELETE FROM pilot_feedback'))sql.exec("DELETE FROM memberships WHERE account_id='a' AND workspace_id='wa'");return {success:true,meta:{changes:Number(sql.prepare(query).run(...args).changes)}};}
 };}};}};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["b"]'};
 const call=(id,query,body,patch={},site=origin)=>{const headers={};if(tokens[id])headers.Cookie='__Host-bc_session='+tokens[id];if(body!==undefined){headers.Origin=site;headers['Content-Type']='application/json';}return (body===undefined?get:post)({env:{...env,...patch},request:new Request(origin+'/api/pilot-feedback?'+query,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)})});};
 return {call,sql,revokeAtDelete:()=>{removeOnDelete=true;}};
}
test('pilot feedback is voluntary, isolated, editable and removable',async t=>{
 const {call}=await setup(t);
 assert.equal((await call('a','workspace=wa',undefined,{PILOT_FEEDBACK_ENABLED:'false'})).status,503);
 assert.equal((await call('none','workspace=wa')).status,401);
 assert.equal((await call('b','workspace=wa')).status,403);
 assert.equal((await call('m','workspace=wa',valid)).status,403);
 assert.equal((await call('a','workspace=wa',{...valid,consent:false})).status,400);
 assert.equal((await call('a','workspace=wa',valid,{},'https://other.example.test')).status,403);
 assert.equal((await call('a','workspace=wa',valid)).status,200);
 assert.equal((await (await call('a','workspace=wa')).json()).feedback.ease,4);
 assert.equal((await call('a','workspace=wa',{...valid,ease:5})).status,200);
 assert.equal((await (await call('a','workspace=wa')).json()).feedback.ease,5);
 assert.equal((await call('a','summary=true')).status,403);
 const summary=await (await call('b','summary=true')).json();
 assert.equal(summary.summary.responses,1);assert.equal(summary.summary.average_ease,5);assert.equal(summary.selfReported,true);
 assert.equal((await (await call('b','workspace=wb')).json()).feedback,null);
 assert.equal((await call('b','workspace=wa',{action:'clear'})).status,403);
 for(let i=0;i<2;i++)assert.equal((await (await call('a','workspace=wa',{action:'clear'})).json()).cleared,true);
 assert.equal((await (await call('a','workspace=wa')).json()).feedback,null);
});
test('a revoked owner cannot receive false confirmation of a feedback deletion',async t=>{
 const {call,sql,revokeAtDelete}=await setup(t);
 assert.equal((await call('a','workspace=wa',valid)).status,200);
 revokeAtDelete();
 assert.equal((await call('a','workspace=wa',{action:'clear'})).status,403);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM pilot_feedback').get().n,1);
});