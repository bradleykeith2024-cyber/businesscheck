import test from 'node:test';
import assert from 'node:assert/strict';
import {runRecoveryDrill} from '../scripts/recovery-remote-drill-core.mjs';
import {SOURCE,TARGET} from '../scripts/recovery-remote-preflight.mjs';

const sourceId='00000000-0000-4000-8000-000000000001';
const targetId='00000000-0000-4000-8000-000000000002';
const migrations=['001_test.sql','002_test.sql'];
const fixture={
 accounts:[{id:'a',email:'alice@example.test'},{id:'b',email:'bob@example.test'},{id:'blocked',email:'blocked@example.test'}],
 d1_migrations:migrations.map((name,i)=>({id:i+1,name})),
 workspaces:[{id:'wa'},{id:'wb'}],workspace_documents:[{id:'a',payload:'A'},{id:'b',payload:'B'}],
 pilot_feedback:[{id:'a'},{id:'b'}],workspace_deletion_requests:[{id:'a'},{id:'b'}],payment_ledger:[{id:'a'}],
 account_restrictions:[{account_id:'blocked',kind:'permanent',reason:'confirmed_fraud',revoked_at:null}],
 admin_audit:[{target_id:'fictional-confirmed',reason_code:'confirmed'},{target_id:'fictional-dismissed',reason_code:'dismissed'}],
 account_sessions:[{account_id:'a',revoked_at:null},{account_id:'b',revoked_at:null},{account_id:'blocked',revoked_at:100}],
 oidc_login_state:[{id:'test'}]
};
const clone=obj=>structuredClone(obj);
function makeClient(mode='normal'){
 const state={[SOURCE]:{},[TARGET]:mode==='populated'?{old:[{id:1}]}:{}};
 const calls=[];let backup, inventoryCalls=0;
 const expect=(name,id,expected)=>{assert.equal(name,expected);assert.equal(id,expected===SOURCE?sourceId:targetId);};
 const objects=name=>Object.keys(state[name]).map(name=>({type:'table',name,tbl_name:name,sql:`CREATE TABLE ${name}(id TEXT)`}));
 return {calls,state,client:{
  list(){inventoryCalls++;return [{name:SOURCE,uuid:sourceId},{name:TARGET,uuid:mode==='identity-change'&&inventoryCalls>1?sourceId:targetId}];},
  query(name,id,sql){expect(name,id,name);assert.ok(name===SOURCE||name===TARGET);
   if(sql==='PRAGMA foreign_key_check')return [];
   if(sql.includes('sqlite_schema'))return objects(name);
   const m=sql.match(/^SELECT \* FROM "([a-z0-9_]+)"$/);assert.ok(m,`Unexpected query: ${sql}`);return clone(state[name][m[1]]||[]);
  },
  migrateSource(name,id){expect(name,id,SOURCE);calls.push('migrate');if(mode==='migration-fails')throw Error('migration failed');state[name]={d1_migrations:clone(fixture.d1_migrations)};},
  seedSource(name,id){expect(name,id,SOURCE);calls.push('seed');state[name]=clone(fixture);if(mode==='unexpected-source')state[name].accounts.push({email:'unexpected@example.test'});},
  exportSource(name,id){expect(name,id,SOURCE);calls.push('export');backup=clone(state[name]);if(mode==='destination-drift')state[TARGET]={new_data:[]};},
  importTarget(name,id){expect(name,id,TARGET);calls.push('import');state[name]=clone(backup);if(mode==='mismatch')state[name].workspace_documents[0].payload='corrupted';},
  sanitizeTarget(name,id){expect(name,id,TARGET);calls.push('sanitize');state[name].account_sessions.forEach(r=>{if(r.revoked_at===null||mode==='overwrite-revocation')r.revoked_at=200;});state[name].oidc_login_state=[];if(mode==='sanitize-side-effect')state[name].payment_ledger=[];}
 }};
}
const run=(ctx,overrides={})=>runRecoveryDrill({client:ctx.client,sourceId,targetId,migrations,confirmedIsolatedWrite:true,...overrides});

test('success compares all rows and schema, then sanitizes target only',async()=>{
 const c=makeClient();const result=await run(c);assert.equal(result.verified,true);assert.equal(result.tables,Object.keys(fixture).length);
 assert.deepEqual(c.calls,['migrate','seed','export','import','sanitize']);assert.deepEqual(c.state[SOURCE],fixture);
 assert.equal(c.state[TARGET].oidc_login_state.length,0);assert.deepEqual(c.state[TARGET].account_sessions.map(r=>r.revoked_at),[200,200,100]);
});
test('no owner decision means no write',async()=>{const c=makeClient();await assert.rejects(run(c,{confirmedIsolatedWrite:false}),/owner approval/);assert.deepEqual(c.calls,[]);});
test('same database IDs fail before any write',async()=>{const c=makeClient();await assert.rejects(run(c,{targetId:sourceId}),/distinct/);assert.deepEqual(c.calls,[]);});
test('populated destination fails before any write',async()=>{const c=makeClient('populated');await assert.rejects(run(c),/contains application schema/);assert.deepEqual(c.calls,[]);});
test('changed identity fails closed before any mutation',async()=>{const c=makeClient('identity-change');await assert.rejects(run(c),/identity changed/);assert.deepEqual(c.calls,[]);});
test('failed migration is not retried',async()=>{const c=makeClient('migration-fails');await assert.rejects(run(c),/migration failed/);assert.deepEqual(c.calls,['migrate']);});
test('unexpected fixture cannot be exported',async()=>{const c=makeClient('unexpected-source');await assert.rejects(run(c),/fictional account fixture/);assert.deepEqual(c.calls,['migrate','seed']);});
test('destination drift after export prevents import',async()=>{const c=makeClient('destination-drift');await assert.rejects(run(c),/not empty/);assert.deepEqual(c.calls,['migrate','seed','export']);});
test('same-count corrupted restore prevents session sanitization',async()=>{const c=makeClient('mismatch');await assert.rejects(run(c),/differ from source/);assert.deepEqual(c.calls,['migrate','seed','export','import']);});
test('unexpected changes during session sanitization fail the drill',async()=>{const c=makeClient('sanitize-side-effect');await assert.rejects(run(c),/Unexpected restored data change/);assert.deepEqual(c.calls,['migrate','seed','export','import','sanitize']);});

for(const [label,mutate] of [
 ['blocked session is active',d=>d.account_sessions[2].revoked_at=null],
 ['unrestricted session is revoked',d=>d.account_sessions[1].revoked_at=100],
 ['duplicate account replaces another',d=>d.account_sessions[0].account_id='b'],
 ['revocation timestamp is malformed',d=>d.account_sessions[2].revoked_at='100'],
 ['login state is missing',d=>d.oidc_login_state=[]]
]){
 test('refuse export when '+label,async()=>{
  const c=makeClient(),seed=c.client.seedSource;
  c.client.seedSource=(...args)=>{seed(...args);mutate(c.state[SOURCE]);};
  await assert.rejects(run(c),/fictional/);
  assert.deepEqual(c.calls,['migrate','seed']);
 });
}
test('sanitizing must preserve the blocked session revocation time',async()=>{
 await assert.rejects(run(makeClient('overwrite-revocation')),/Existing session revocation changed/);
});
