import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preflight,SOURCE,TARGET} from '../scripts/recovery-remote-preflight.mjs';
const sourceId='11111111-1111-4111-8111-111111111111',targetId='22222222-2222-4222-8222-222222222222';
const inventory=[{name:SOURCE,uuid:sourceId},{name:TARGET,uuid:targetId},{name:'businesscheck-staging',uuid:'33333333-3333-4333-8333-333333333333'}];
const fixture=(dbs=inventory,rows=[])=>{const calls=[];return {calls,client:{list:async()=>dbs,query:async(name,id,sql)=>{calls.push({name,id,sql});return rows;}}};};
test('only distinct, exact dedicated database identities and empty schemas pass',async()=>{
 const {client,calls}=fixture();assert.equal((await preflight({sourceId,targetId,client})).verified,true);
 assert.equal(calls.length,4);assert.deepEqual([...new Set(calls.map(x=>x.name))],[SOURCE,TARGET]);assert.ok(calls.every(x=>/^(SELECT|PRAGMA foreign_key_check)/.test(x.sql)));
});
test('reject identical, missing, malformed or staging UUID before queries',async()=>{
 for(const ids of [{sourceId,targetId:sourceId},{sourceId:'',targetId},{sourceId:'bad',targetId},{sourceId:inventory[2].uuid,targetId}]){
  const {client,calls}=fixture();await assert.rejects(preflight({...ids,client}));assert.equal(calls.length,0);
 }
});
test('reject renamed, duplicate, absent or mismatched targets before queries',async()=>{
 for(const dbs of [inventory.slice(0,1),[{name:'wrong',uuid:sourceId},inventory[1]],[...inventory,inventory[1]],[inventory[0],{name:TARGET,uuid:sourceId}]]){
  const {client,calls}=fixture(dbs);await assert.rejects(preflight({sourceId,targetId,client}));assert.equal(calls.length,0);
 }
});
test('reject nonempty or unavailable schema, and integrity violations',async()=>{
 for(const rows of [[{type:'table',name:'accounts'}],null]){
  const {client}=fixture(inventory,rows);await assert.rejects(preflight({sourceId,targetId,client}));
 }
 const {client}=fixture();client.query=async(name,id,sql)=>sql.startsWith('PRAGMA')?[{table:'orphan'}]:[];
 await assert.rejects(preflight({sourceId,targetId,client}),/foreign-key/);
});
