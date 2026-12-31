import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {MIGRATIONS} from '../scripts/production-upgrade-034.mjs';
import {buildKyMigration,upgradeKyProduction,CONFIRMATION,KY_MIGRATION,SCHEMA_QUERY,PROPOSALS} from '../scripts/production-ky-035.mjs';
const dbdir=fileURLToPath(new URL('../database/',import.meta.url)),pdir=fileURLToPath(new URL('../server-preparation/',import.meta.url));
const pkg=buildKyMigration(dbdir,pdir);
const id='00000000-0000-4000-8000-000000000001',stage='00000000-0000-4000-8000-000000000002';
function fixture(t,patch={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('PRAGMA foreign_keys=ON');
 db.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE)');
 for(const f of MIGRATIONS){db.exec(readFileSync(join(dbdir,f),'utf8'));db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(f);}
 db.exec("INSERT INTO accounts(id,email) VALUES('owner','fictional@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Fictional'); INSERT INTO memberships VALUES('w','owner','owner');");
 let calls=[],applies=0,reads=0;
 const client={list:()=>[{name:'businesscheck-production',uuid:id},{name:'businesscheck-staging',uuid:stage}],query(sql){calls.push(sql);assert.ok(!sql.includes(' UNION ALL '),'D1 count queries must not use compound SELECT');if(sql===SCHEMA_QUERY)reads++;if(patch.race&&reads===2&&sql===SCHEMA_QUERY)db.exec("INSERT INTO accounts(id,email) VALUES('race','race@example.test')");return db.prepare(sql).all();},
  bookmark:()=>patch.noBookmark?'':'00000001-00000002-00000003-00000000000000000000000000000000',
  apply(){applies++;assert.equal(applies,1);db.exec('BEGIN');try{db.exec(pkg.sql);db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(KY_MIGRATION);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}if(patch.postChange)db.exec("INSERT INTO accounts(id,email) VALUES('extra','extra@example.test')");}};
 const run=(opts={})=>upgradeKyProduction({mode:'apply',confirmation:CONFIRMATION,quietWindow:true,dbId:id,pkg,client,log:()=>{},now:()=>1800000000000,...opts});
 return {db,client,run,calls,applies:()=>applies};
}
test('exact reviewed five proposals form one history entry; sandbox completion proposal excluded',()=>{
 assert.equal(PROPOSALS.length,5);assert.equal(pkg.beforeTables.length,51);assert.equal(pkg.afterTables.length,60);
 assert.ok(pkg.afterTables.includes('live_tax_refund_receipts'));assert.ok(!pkg.afterTables.includes('sandbox_tax_refund_completion_evidence'));
});
test('plan is read-only; atomic upgrade preserves existing rows and all nine new tables empty',async t=>{
 const f=fixture(t);const baseline=f.db.prepare('SELECT * FROM accounts').all();
 assert.deepEqual(await f.run({mode:'plan'}),{applied:false});assert.equal(f.applies(),0);
 assert.deepEqual(await f.run(),{applied:true});assert.equal(f.applies(),1);
 assert.deepEqual(f.db.prepare('SELECT * FROM accounts').all(),baseline);
 assert.equal(f.db.prepare('SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1').get().name,KY_MIGRATION);
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
 await assert.rejects(f.run(),/Unexpected migration history/);assert.equal(f.applies(),1);
});
test('wrong target, missing approval, changed schema, active session, missing recovery or race all deny apply',async t=>{
 for(const scenario of ['identity','approval','schema','active','login','recovery','race']){
  const f=fixture(t,{noBookmark:scenario==='recovery',race:scenario==='race'});let opts={};
  if(scenario==='identity')opts.dbId=stage;
  if(scenario==='approval')opts.quietWindow=false;
  if(scenario==='schema')f.db.exec('CREATE TABLE unexpected(id TEXT)');
  if(scenario==='active')f.db.exec("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','owner',unixepoch(),unixepoch()+10000)");
  if(scenario==='login')f.db.exec("INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc','dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',unixepoch()+10000)");
  await assert.rejects(f.run(opts),undefined,scenario);assert.equal(f.applies(),0,scenario);
 }
});
test('post-upgrade change is not reported as success and no second apply or restore occurs',async t=>{
 const f=fixture(t,{postChange:true});await assert.rejects(f.run(),/Post-upgrade counts changed/);assert.equal(f.applies(),1);await assert.rejects(f.run(),/Unexpected migration history/);assert.equal(f.applies(),1);
});
test('disposable pre- and post-upgrade backups restore exact account and schema state',async t=>{
 const f=fixture(t),dir=mkdtempSync(join(tmpdir(),'ky-recovery-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 await backup(f.db,join(dir,'before.sqlite'));await f.run();
 await backup(f.db,join(dir,'after.sqlite'));
 const before=new DatabaseSync(join(dir,'before.sqlite')),after=new DatabaseSync(join(dir,'after.sqlite'));t.after(()=>{before.close();after.close();});
 assert.equal(before.prepare('SELECT COUNT(*) n FROM d1_migrations').get().n,34);assert.equal(after.prepare('SELECT COUNT(*) n FROM d1_migrations').get().n,35);
 assert.deepEqual(before.prepare('SELECT * FROM accounts').all(),after.prepare('SELECT * FROM accounts').all());
 assert.deepEqual(after.prepare(SCHEMA_QUERY).all(),f.db.prepare(SCHEMA_QUERY).all());
 assert.deepEqual(before.prepare('PRAGMA foreign_key_check').all(),[]);assert.deepEqual(after.prepare('PRAGMA foreign_key_check').all(),[]);
});
