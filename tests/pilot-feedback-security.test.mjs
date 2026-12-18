import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
 PRAGMA foreign_keys=ON;
 CREATE TABLE workspaces(id TEXT PRIMARY KEY);
 INSERT INTO workspaces VALUES ('wa'),('wb');
 INSERT INTO memberships VALUES ('wa','a','owner'),('wb','b','owner'),('wa','m','member');`);
 sql.exec(readFileSync(new URL('../database/031_pilot_feedback.sql',import.meta.url),'utf8'));
 const now=Math.floor(Date.now()/1000);
 for(const [id,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES(?,?,?,?,NULL)').run(await sessionHash(token),id,now-10,now+600);
 let removeOnDelete=false,removeOnRead=false;
 const DB={prepare(query){return {bind(...args){return {
 first:async()=>{if(removeOnRead&&query.startsWith('SELECT')&&query.includes('pilot_feedback'))sql.exec("DELETE FROM memberships WHERE account_id='a' AND workspace_id='wa'");return sql.prepare(query).get(...args);},
 all:async()=>({success:true,results:sql.prepare(query).all(...args)}),
 run:async()=>{if(removeOnDelete&&query.startsWith('DELETE FROM pilot_feedback'))sql.exec("DELETE FROM memberships WHERE account_id='a' AND workspace_id='wa'");return {success:true,meta:{changes:Number(sql.prepare(query).run(...args).changes)}};}
 };}};}};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["b"]'};
 const call=(id,query,body,patch={},site=origin)=>{const headers={};if(tokens[id])headers.Cookie='__Host-bc_session='+tokens[id];if(body!==undefined){headers.Origin=site;headers['Content-Type']='application/json';}return (body===undefined?get:post)({env:{...env,...patch},request:new Request(origin+'/api/pilot-feedback?'+query,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)})});};
 return {call,sql,revokeAtDelete:()=>{removeOnDelete=true;},revokeAtRead:()=>{removeOnRead=true;}};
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
test('feedback rejects invalid fields and oversized bodies without persisting changes',async t=>{
 const {call,sql}=await setup(t);
 for(const patch of [{ease:0},{ease:6},{ease:2.5},{ease:'4'},{profile_completed:1},{customer_test_completed:null},{return_intent:'unknown'},{payment_interest:'unknown'},{blocker:'unknown'},{action:'other'},{consent:'true'},{padding:'x'.repeat(2048)},{padding:'é'.repeat(1024)}]){
  assert.equal((await call('a','workspace=wa',{...valid,...patch})).status,400,JSON.stringify(patch).slice(0,80));
 }
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM pilot_feedback').get().n,0);
 for(const flag of ['CUSTOMER_AUTH_ENABLED','CUSTOMER_PILOT_ENABLED','PILOT_FEEDBACK_ENABLED']){
  assert.equal((await call('a','workspace=wa',valid,{[flag]:'false'})).status,503);
 }
 assert.equal((await call('a','workspace=wa',valid)).status,200);
 assert.equal((await call('a','workspace=wa',{...valid,ease:0})).status,400);
 assert.equal((await (await call('a','workspace=wa')).json()).feedback.ease,4);
});
test('aggregate updates reflect one response per workspace and cascade deletion',async t=>{
 const {call,sql}=await setup(t);
 const aggregate=async()=>{const r=await call('b','summary=true');assert.equal(r.status,200);return r.json();};
 let d=await aggregate();assert.equal(d.summary.responses,0);assert.equal(d.summary.average_ease,null);
 assert.equal((await call('a','workspace=wa',valid)).status,200);
 assert.equal((await call('b','workspace=wb',{...valid,ease:2,profile_completed:false,job_test_completed:false,return_intent:'no',payment_interest:'yes',blocker:'navigation'})).status,200);
 d=await aggregate();
 for(const [key,expected] of Object.entries({responses:2,profiles:1,customers:2,quotes:2,jobs:1,average_ease:3,would_return:1,interested_in_paying:1}))assert.equal(d.summary[key],expected,key);
 assert.deepEqual(d.blockers.map(x=>[x.blocker,x.responses]),[['navigation',1],['none',1]]);
 assert.equal((await call('a','workspace=wa',{...valid,ease:5,blocker:'navigation'})).status,200);
 d=await aggregate();assert.equal(d.summary.responses,2);assert.equal(d.summary.average_ease,3.5);assert.deepEqual(d.blockers.map(x=>[x.blocker,x.responses]),[['navigation',2]]);
 for(const admins of ['not-json','{}','["b",null]','[]'])assert.equal((await call('b','summary=true',undefined,{PILOT_FEEDBACK_ADMIN_ACCOUNTS:admins})).status,403);
 sql.exec("DELETE FROM workspaces WHERE id='wa'");
 d=await aggregate();assert.equal(d.summary.responses,1);assert.equal(d.summary.average_ease,2);
 assert.equal((await (await call('b','workspace=wb',{action:'clear'})).json()).cleared,true);
 d=await aggregate();assert.equal(d.summary.responses,0);assert.equal(d.summary.average_ease,null);assert.deepEqual(d.blockers,[]);
});

test('feedback read rechecks owner membership in the same query as the private response',async t=>{
 const {call,sql,revokeAtRead}=await setup(t);
 assert.equal((await (await call('a','workspace=wa')).json()).feedback,null);
 assert.equal((await call('a','workspace=wa',valid)).status,200);
 const before=await (await call('a','workspace=wa')).json();
 assert.equal(before.feedback.ease,4);
 assert.equal(Object.hasOwn(before.feedback,'feedback_workspace'),false);
 revokeAtRead();
 const result=await call('a','workspace=wa');
 assert.equal(result.status,403);
 assert.deepEqual(await result.json(),{error:'Forbidden.'});
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM pilot_feedback').get().n,1);
});
