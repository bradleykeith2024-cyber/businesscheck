import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {KY_MONITOR_ADMISSION_CAPACITY_SQL as cap,kyMonitorNewAdmissionCapacity} from '../server-preparation/ky-monitor-admission-capacity.js';

function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE checkout_attempts(id TEXT PRIMARY KEY,state TEXT);
 CREATE TABLE checkout_tax_modes(attempt_id TEXT PRIMARY KEY,environment TEXT,mode TEXT);
 CREATE TABLE live_ky_renewal_releases(id INTEGER PRIMARY KEY);
 CREATE TABLE live_ky_refund_releases(id INTEGER PRIMARY KEY);
 CREATE TABLE live_tax_refund_observations(id INTEGER PRIMARY KEY);`);
 const add=(id,state='completed',environment='live',mode='stripe_automatic_exclusive')=>{
  db.prepare('INSERT INTO checkout_attempts VALUES(?,?)').run(id,state);
  db.prepare('INSERT INTO checkout_tax_modes VALUES(?,?,?)').run(id,environment,mode);
 };
 const wrapped={prepare(sql){return{first:async()=>db.prepare(sql).get()}}};
 return {db,add,wrapped};
}
test('counts exact monitored live holds including historical completed, not sandbox or terminal failures',async()=>{
 const {db,add,wrapped}=fixture();
 try{
  ['creating','open','uncertain','completed','completed','completed','completed','completed'].forEach((state,i)=>add('h'+i,state));
  add('sandbox','completed','sandbox');add('failed','failed');add('expired','expired');add('legacy','completed','live','reviewed_no_collection');
  assert.equal(await kyMonitorNewAdmissionCapacity(wrapped),true);
  add('ninth');
  assert.equal(await kyMonitorNewAdmissionCapacity(wrapped),false);
 }finally{db.close();}
});
test('atomic reservation predicate admits ninth hold and denies tenth without orphan',()=>{
 const {db,add}=fixture();
 try{
  for(let i=0;i<8;i++)add('h'+i);
  const reserve=id=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=db.prepare(`INSERT INTO checkout_attempts SELECT ?,'creating' WHERE ${cap} RETURNING id`).get(id);
    if(row)db.prepare("INSERT INTO checkout_tax_modes VALUES(?,'live','stripe_automatic_exclusive')").run(id);
    db.exec('COMMIT');return row?.id;
   }catch(e){db.exec('ROLLBACK');throw e;}
  };
  assert.equal(reserve('ninth'),'ninth');
  assert.equal(reserve('tenth'),undefined);
  assert.equal(db.prepare("SELECT count(*) AS n FROM checkout_attempts WHERE id='tenth'").get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM checkout_tax_modes').get().n,9);
 }finally{db.close();}
});
for(const table of ['live_ky_renewal_releases','live_ky_refund_releases','live_tax_refund_observations']){
 test(table+' historical growth stops new admission before scan page exhaustion',async()=>{
  const {db,wrapped}=fixture();
  try{
   const ins=db.prepare('INSERT INTO '+table+' DEFAULT VALUES');
   for(let i=0;i<100;i++)ins.run();
   assert.equal(await kyMonitorNewAdmissionCapacity(wrapped),true);
   ins.run();
   assert.equal(await kyMonitorNewAdmissionCapacity(wrapped),false);
  }finally{db.close();}
 });
}
test('missing/unverified schema or response fails closed',async()=>{
 const {db,wrapped}=fixture();
 try{
  db.exec('DROP TABLE live_ky_refund_releases');
  assert.equal(await kyMonitorNewAdmissionCapacity(wrapped),false);
  assert.equal(await kyMonitorNewAdmissionCapacity({prepare:()=>({first:async()=>({available:'1'})})}),false);
 }finally{db.close();}
});
