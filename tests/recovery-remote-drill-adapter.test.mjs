import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRecoveryAdapter} from '../scripts/recovery-remote-drill-adapter.mjs';
import {runRecoveryDrill} from '../scripts/recovery-remote-drill-core.mjs';
import {fictionalSeed,fictionalSeedSql} from '../scripts/recovery-remote-fixture.mjs';
import {SOURCE,TARGET} from '../scripts/recovery-remote-preflight.mjs';

const sourceId='00000000-0000-4000-8000-000000000001';
const targetId='00000000-0000-4000-8000-000000000002';
const accountId='0'.repeat(32),writeToken='fake-test-token-not-an-actual-credential';
const migrations=['001_test.sql','002_test.sql'];
const fixture={
 accounts:[{id:'a',email:'alice@example.test'},{id:'b',email:'bob@example.test'},{id:'blocked',email:'blocked@example.test'}],
 d1_migrations:migrations.map((name,i)=>({id:i+1,name})),workspaces:[{id:'wa'},{id:'wb'}],
 workspace_documents:[{id:'a',payload:'A'},{id:'b',payload:'B'}],pilot_feedback:[{id:'a'},{id:'b'}],
 workspace_deletion_requests:[{id:'a'},{id:'b'}],payment_ledger:[{id:'a'}],
 account_restrictions:[{account_id:'blocked',kind:'permanent',reason:'confirmed_fraud',revoked_at:null}],
 admin_audit:[{target_id:'fictional-confirmed',reason_code:'confirmed'},{target_id:'fictional-dismissed',reason_code:'dismissed'}],
 account_sessions:[{account_id:'a',revoked_at:null},{account_id:'b',revoked_at:null},{account_id:'blocked',revoked_at:100}],oidc_login_state:[{id:'test'}]
};
const clone=structuredClone;
const json=results=>JSON.stringify([{success:true,results}]);
function setup(t,mode='normal',overrides={}){
 const migrationDir=mkdtempSync(join(tmpdir(),'bc-fixture-migrations-'));
 for(const name of migrations)writeFileSync(join(migrationDir,name),'-- fixture migration');
 t.after(()=>rmSync(migrationDir,{recursive:true,force:true}));
 const state={RECOVERY_SOURCE:{},RECOVERY_TARGET:{}},writes=[];let workDir,backupPath;
 function exec(binary,args,opts){
  assert.equal(binary,'/fictional/pinned/wrangler');assert.equal(args[0],'d1');assert.equal(opts.env.CLOUDFLARE_API_TOKEN,writeToken);
  assert.deepEqual(Object.keys(opts.env).sort(),['CI','CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN','CLOUDFLARE_SEND_METRICS','HOME','PATH','TMPDIR','XDG_CACHE_HOME','XDG_CONFIG_HOME'].sort());
  assert.equal(opts.env.CLOUDFLARE_SEND_METRICS,'false');assert.equal(opts.env.CLOUDFLARE_ACCOUNT_ID,accountId);
  assert.ok(!args.includes(writeToken));assert.deepEqual(opts.stdio,['ignore','pipe','pipe']);
  workDir=opts.cwd;const config=JSON.parse(readFileSync(args.at(-1),'utf8'));
  assert.deepEqual(config.d1_databases.map(({binding,database_name,database_id})=>[binding,database_name,database_id]),[['RECOVERY_SOURCE',SOURCE,sourceId],['RECOVERY_TARGET',TARGET,targetId]]);
  const [_,op,binding]=args;
  if(op==='list')return JSON.stringify([{name:SOURCE,uuid:sourceId},{name:TARGET,uuid:mode==='bad-identity'?sourceId:targetId}]);
  assert.ok(args.includes('--remote'));assert.ok(!args.includes('--local'));
  if(op==='migrations'){
   assert.equal(binding,'apply');assert.equal(args[3],'RECOVERY_SOURCE');assert.ok(args.includes('--force'));writes.push('migrate');
   if(mode==='migration-fails')throw Error('simulated provider response');
   state.RECOVERY_SOURCE=Object.fromEntries(Object.keys(fixture).map(k=>[k,[]]));state.RECOVERY_SOURCE.d1_migrations=clone(fixture.d1_migrations);
   if(mode==='preexisting-account')state.RECOVERY_SOURCE.accounts=[{email:'not-fixture@example.test'}];return 'migration success';
  }
  assert.ok(Object.hasOwn(state,binding));
  if(op==='export'){
   assert.equal(binding,'RECOVERY_SOURCE');assert.ok(args.includes('--skip-confirmation'));writes.push('export');backupPath=args[args.indexOf('--output')+1];assert.equal(backupPath,join(workDir,'fixture-backup.sql'));
   writeFileSync(backupPath,JSON.stringify(state[binding]));if(mode==='target-drift')state.RECOVERY_TARGET={unexpected:[]};return 'export success';
  }
  assert.equal(op,'execute');
  if(args.includes('--file')){
   assert.equal(binding,'RECOVERY_TARGET');assert.equal(args[args.indexOf('--file')+1],backupPath);writes.push('import');state[binding]=JSON.parse(readFileSync(backupPath,'utf8'));return 'import success';
  }
  const sql=args[args.indexOf('--command')+1];
  if(sql==='PRAGMA foreign_key_check')return json([]);
  if(sql.includes('sqlite_schema'))return json(Object.keys(state[binding]).map(name=>({type:'table',name,tbl_name:name,sql:`CREATE TABLE ${name}(id TEXT)`})));
  const m=sql.match(/^SELECT \* FROM "([a-z0-9_]+)"$/i);if(m)return json(clone(state[binding][m[1]]||[]));
  if(sql.startsWith('INSERT INTO accounts')){
   assert.equal(binding,'RECOVERY_SOURCE');assert.match(sql,/alice@example\.test/);assert.match(sql,/fictional-confirmed/);assert.equal(sql.split('\n').length,25);assert.ok(!sql.includes('DELETE FROM'));
   writes.push('seed');state[binding]=clone(fixture);return json([]);
  }
  assert.match(sql,/^UPDATE account_sessions SET revoked_at=\d+ WHERE revoked_at IS NULL;\nDELETE FROM oidc_login_state;$/);assert.equal(binding,'RECOVERY_TARGET');writes.push('sanitize');state[binding].account_sessions.forEach(r=>{if(r.revoked_at===null)r.revoked_at=200;});state[binding].oidc_login_state=[];return json([]);
 }
 const adapter=createRecoveryAdapter({sourceId,targetId,accountId,writeToken,wrangler:'/fictional/pinned/wrangler',migrationDir,confirmedIsolatedWrite:true,exec,...overrides});
 t.after(()=>adapter.close());
 return {adapter,state,writes,workDir:()=>workDir,backupPath:()=>backupPath};
}
const run=({adapter})=>runRecoveryDrill({client:adapter.client,sourceId,targetId,migrations:adapter.migrations,confirmedIsolatedWrite:true});

test('fixed fixture contains exactly the reviewed fictional insertions and no raw session tokens',()=>{const now=1700000000;const seed=fictionalSeed(now);const sql=fictionalSeedSql(now);assert.equal(seed.length,25);assert.equal(sql.split('\n').length,25);assert.ok(!sql.includes('?'));assert.ok(!sql.includes('a'.repeat(64)));assert.ok(!sql.includes('b'.repeat(64)));assert.ok(!sql.includes('9'.repeat(64)));assert.match(sql,/fictional-payment/);assert.throws(()=>fictionalSeedSql(0),/timestamp/);});
test('adapter and core complete a simulated backup and restore with fixed bindings',async t=>{const c=setup(t);const r=await run(c);assert.equal(r.verified,true);assert.deepEqual(c.writes,['migrate','seed','export','import','sanitize']);assert.deepEqual(c.state.RECOVERY_SOURCE,fixture);assert.ok(c.state.RECOVERY_TARGET.account_sessions.every(r=>r.revoked_at!==null));assert.equal(c.state.RECOVERY_TARGET.oidc_login_state.length,0);assert.ok(existsSync(c.backupPath()));c.adapter.close();assert.ok(!existsSync(c.workDir()));});
test('adapter refuses unapproved creation before credential use',t=>{assert.throws(()=>setup(t,'normal',{confirmedIsolatedWrite:false}),/owner approval/);});
test('adapter rejects arbitrary SQL and work destinations without calling provider',async t=>{const c=setup(t);assert.throws(()=>c.adapter.client.query(SOURCE,sourceId,'DROP TABLE accounts'),/Unexpected read query/);await assert.rejects(c.adapter.client.migrateSource(TARGET,targetId),/mutation destination/);await assert.rejects(c.adapter.client.migrateSource(SOURCE,targetId),/role or ID/);assert.deepEqual(c.writes,[]);});
test('wrong inventory fails before any write',async t=>{const c=setup(t,'bad-identity');await assert.rejects(run(c),/mismatch|Ambiguous database identity/);assert.deepEqual(c.writes,[]);});
test('provider failure is redacted and cannot be retried',async t=>{const c=setup(t,'migration-fails');await assert.rejects(run(c),/D1 operation failed/);assert.deepEqual(c.writes,['migrate']);await assert.rejects(c.adapter.client.migrateSource(SOURCE,sourceId),/stage/);});
test('adapter refuses to seed a source with unexpected pre-existing records',async t=>{const c=setup(t,'preexisting-account');await assert.rejects(run(c),/pre-existing records/);assert.deepEqual(c.writes,['migrate']);});
test('adapter refuses direct import when target is no longer empty',async t=>{const c=setup(t,'target-drift');const x=c.adapter.client;await x.migrateSource(SOURCE,sourceId);await x.seedSource(SOURCE,sourceId);await x.exportSource(SOURCE,sourceId);await assert.rejects(x.importTarget(TARGET,targetId),/still be empty/);assert.deepEqual(c.writes,['migrate','seed','export']);});
test('adapter refuses direct import if private backup was changed',async t=>{const c=setup(t);const x=c.adapter.client;await x.migrateSource(SOURCE,sourceId);await x.seedSource(SOURCE,sourceId);await x.exportSource(SOURCE,sourceId);writeFileSync(c.backupPath(),'tampered');await assert.rejects(x.importTarget(TARGET,targetId),/backup changed/);assert.deepEqual(c.writes,['migrate','seed','export']);});
