import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {takeRateSlot} from '../server-preparation/rate-limit.js';

function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec(readFileSync(new URL('../database/008_sessions_rate.sql',import.meta.url),'utf8'));
 const db={prepare(query){return {bind(...args){return {run:async()=>({success:true,results:sql.prepare(query).all(...args)})};}};}};
 return {db,sql};
}

test('fixed windows enforce the cap, isolate verified scopes and reset exactly on a boundary',async t=>{
 const {db,sql}=fixture(t);
 const slot=(scope,now)=>takeRateSlot(db,scope,now,60,2);
 assert.deepEqual(await slot('ai:alice',120),{allowed:true,retryAfter:60});
 assert.deepEqual(await slot('ai:alice',121),{allowed:true,retryAfter:59});
 assert.deepEqual(await slot('ai:alice',179),{allowed:false,retryAfter:1});
 assert.deepEqual(await slot('ai:bob',179),{allowed:true,retryAfter:1});
 assert.deepEqual(await slot('workspace-export:alice',179),{allowed:true,retryAfter:1});
 assert.deepEqual(await slot('ai:alice',180),{allowed:true,retryAfter:60});
 assert.equal(sql.prepare("SELECT requests FROM request_windows WHERE scope='ai:alice' AND window_start=120").get().requests,2);
 assert.equal(sql.prepare("SELECT requests FROM request_windows WHERE scope='ai:alice' AND window_start=180").get().requests,1);
});

test('only explicitly successful exact D1 reservation rows permit use',async()=>{
 const row={scope:'ai:fictional',window_start:120,requests:1};
 const call=result=>takeRateSlot({prepare:()=>({bind:()=>({run:async()=>result})})},row.scope,125,60,3);
 assert.deepEqual(await call({success:true,results:[row],meta:{changes:3}}),{allowed:true,retryAfter:55});
 assert.deepEqual(await call({success:true,results:[],meta:{changes:0}}),{allowed:false,retryAfter:55});
 for(const result of [undefined,null,{meta:{changes:1}},{success:false,results:[row]},{success:true},{success:true,results:null},{success:true,results:[row,row]},{success:true,results:[null]},{success:true,results:[{...row,scope:'ai:other'}]},{success:true,results:[{...row,window_start:60}]},{success:true,results:[{...row,requests:0}]},{success:true,results:[{...row,requests:4}]},{success:true,results:[{...row,requests:'1'}]}]){
  await assert.rejects(call(result),/Rate reservation not confirmed/);
 }
});

test('invalid server-derived inputs are rejected before any database access',async()=>{
 const db={prepare(){assert.fail('must not query database');}};
 for(const [scope,now,window,limit] of [['',0,60,1],['a'.repeat(257),0,60,1],['scope',-1,60,1],['scope',1.5,60,1],['scope',1,0,1],['scope',1,60,0],['scope',1,60,Number.MAX_SAFE_INTEGER+1]]){
  await assert.rejects(takeRateSlot(db,scope,now,window,limit),/Invalid rate policy/);
 }
});
