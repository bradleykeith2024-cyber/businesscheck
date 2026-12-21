import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
async function load(path){return import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL(path,import.meta.url))).toString('base64'));}
const {resolveEntitlement}=await load('../server-preparation/entitlements.js');
const {reserveGuarded}=await load('../server-preparation/guarded-reservation.js');
const plans={free:{ai:5,search:0,costMicros:100},paid:{ai:50,search:10,costMicros:1000}};
const billing={status:'active',period_end:200,plan_key:'paid'};
const resolve=(extra={})=>resolveEntitlement({billing,plans,now:100,...extra});
test('active paid membership',()=>assert.equal(resolve().plan,'paid'));
test('expired membership falls back to free',()=>assert.equal(resolve({now:200}).plan,'free'));
test('blocked account cannot use free plan',()=>assert.equal(resolve({restriction:{blocked:true}}).allowed,false));
test('paid restriction falls back to free',()=>assert.equal(resolve({restriction:{paidBlocked:true}}).plan,'free'));
const args={workspace:'w',requestId:'request_1234567890',period:'2026-12',withSearch:false,cost:10,limits:plans.free,platformCeiling:100};
test('search allowance enforced before database access',async()=>assert.equal(await reserveGuarded({}, {...args,withSearch:true}),false));
test('platform ceiling enforced',async()=>assert.equal(await reserveGuarded({}, {...args,platformCeiling:9}),false));
test('unconfirmed database result prevents reservation and raises an availability error',async()=>assert.rejects(reserveGuarded({prepare:()=>({bind:()=>({run:async()=>({meta:{changes:0}})})})},args),/Spending reservation not confirmed/));
test('database error propagates for fail-closed caller',async()=>assert.rejects(reserveGuarded({prepare(){throw Error('offline');}},args),/offline/));

test('known allowance trigger refusals are treated as normal quota exhaustion',async()=>{
 for(const message of ['allowance exhausted','workspace allowance exhausted','D1_ERROR: platform allowance exhausted: SQLITE_CONSTRAINT','D1_ERROR: workspace allowance exhausted: SQLITE_CONSTRAINT_TRIGGER','D1_ERROR: workspace allowance exhausted: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)','platform allowance exhausted: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_TRIGGER)']){
  const db={prepare:()=>({bind:()=>({run:async()=>{throw Error(message);}})})};
  assert.equal(await reserveGuarded(db,args),false);
 }
});
test('unrelated constraint or database failures still propagate',async()=>{
 for(const message of ['D1_ERROR: FOREIGN KEY constraint failed: SQLITE_CONSTRAINT','unexpected workspace allowance exhausted failure','database unavailable','D1_ERROR: workspace allowance exhausted: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)']){
  const db={prepare:()=>({bind:()=>({run:async()=>{throw Error(message);}})})};
  await assert.rejects(reserveGuarded(db,args),error=>error.message===message);
 }
});
test('actual SQLite trigger exhaustion rolls back counters and returns false',async t=>{
 const {DatabaseSync}=await import('node:sqlite');
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','002_commercial','006_usage_guard','007_atomic_guard'])sql.exec(await readFile(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 sql.exec("INSERT INTO workspaces(id,name) VALUES ('w','Test A'),('other','Test B')");
 const db={prepare(query){return {bind(...values){return {run:async()=>{
   const before=sql.prepare('SELECT total_changes() AS n').get().n;
   const results=sql.prepare(query).all(...values);
   const changes=sql.prepare('SELECT total_changes() AS n').get().n-before;
   assert.equal(changes,3,'D1 includes both trigger writes in a successful reservation');
   return {success:true,results,meta:{changes}};
  }};}};}};
 const first={...args,limits:{ai:1,search:0,costMicros:100},platformCeiling:10};
 assert.equal(await reserveGuarded(db,first),true);
 assert.equal(await reserveGuarded(db,{...first,requestId:'request_1234567891'}),false);
 assert.equal(await reserveGuarded(db,{...first,workspace:'other',requestId:'request_1234567892'}),false);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM guarded_requests').get().n,1);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM usage_periods').get().n,1);
 assert.equal(sql.prepare('SELECT reserved_cost_micros AS n FROM platform_usage').get().n,10);
});

test('D1 reservation accepts exact returned row even when trigger writes increase changes',async()=>{
 const db={prepare(query){assert.match(query,/RETURNING request_id$/);return {bind(...values){return {run:async()=>({success:true,results:[{request_id:values[1]}],meta:{changes:3}})};}};}};
 assert.equal(await reserveGuarded(db,args),true);
});
test('missing, wrong or ambiguous returned rows and failed D1 results fail closed',async()=>{
 for(const result of [
  {success:true,results:[],meta:{changes:1}},
  {success:true,results:[{request_id:'another_request_id'}],meta:{changes:3}},
  {success:true,results:[{request_id:args.requestId},{request_id:args.requestId}]},
  {success:false,results:[{request_id:args.requestId}]},
  {meta:{changes:1}},
  null,
  undefined
 ]){
  const db={prepare:()=>({bind:()=>({run:async()=>result})})};
  await assert.rejects(reserveGuarded(db,args),/Spending reservation not confirmed/);
 }
});
