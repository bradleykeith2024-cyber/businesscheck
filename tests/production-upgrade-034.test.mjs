import test from 'node:test';
import assert from 'node:assert/strict';
import {upgradeProduction,CONFIRMATION,MIGRATIONS,EXISTING_TABLES,validateMigrationDirectory} from '../scripts/production-upgrade-034.mjs';
const id='00000000-0000-4000-8000-000000000001',stage='00000000-0000-4000-8000-000000000034';
const indexes=['live_risk_object_history','live_risk_payment_history','live_settlement_payment_history'];
const newTables=['live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts'];
const triggers=['live_refund_execution_audit','live_refund_execution_guard','live_refund_execution_no_delete','live_refund_execution_update_guard','live_risk_apply','live_risk_guard','live_risk_immutable_delete','live_risk_immutable_update','live_settlement_guard','live_settlement_immutable_delete','live_settlement_immutable_update'].sort();
function fixture({databases=[{name:'businesscheck-staging',uuid:stage},{name:'businesscheck-production',uuid:id}],historyCount=32,extraTable=false,marker=null,foreignKeys=[],bookmark='00000001-00000002-00004e2f-00000000000000000000000000000000',badAfter=false,race=false,changedAfter=false,newPopulated=false,missingTrigger=false,missingIndex=false,duplicateIdentity=false}={}){
 let applied=false,verified=0;const calls=[],logs=[];
 const current=()=>[...EXISTING_TABLES,...(applied?newTables:[]),...(extraTable?['unexpected']:[])].sort();
 const client={
  list(){calls.push('list');return duplicateIdentity?[...databases,{name:'unrelated',uuid:id}]:databases;},
  query(sql){
   calls.push(sql);
   if(sql.includes('d1_migrations ORDER BY')){verified++;return MIGRATIONS.slice(0,applied&&!badAfter?34:historyCount).map(name=>({name}));}
   if(sql.includes("type='table'"))return current().map(name=>({name}));
   if(sql.includes('id,origin,purpose'))return marker?[marker]:[];
   if(sql.includes('COUNT(*)')){
    const name=sql.match(/SELECT '([a-z_]+)' AS name, COUNT\(\*\) AS total FROM \1/)?.[1];
    assert.ok(current().includes(name));
    const total=newTables.includes(name)?(newPopulated?1:0):name==='accounts'?2+(race&&verified>1||changedAfter&&applied?1:0):1;
    return [{name,total}];
   }
   if(sql.includes('foreign_key_check'))return foreignKeys;
   if(sql.includes("type='trigger'"))return (missingTrigger?triggers.slice(1):triggers).map(name=>({name}));
   if(sql.includes("type='index'"))return (missingIndex?indexes.slice(1):indexes).map(name=>({name}));
   throw Error('Unexpected query');
  },
  bookmark(timestamp){calls.push('bookmark');assert.match(timestamp,/Z$/);return bookmark;},
  apply(){calls.push('apply');assert.ok(!applied);applied=true;}
 };
 return {calls,logs,run:(options={})=>upgradeProduction({mode:'apply',confirmation:CONFIRMATION,quietWindow:true,dbId:id,files:[...MIGRATIONS],client,log:message=>logs.push(message),now:()=>Date.parse('2030-01-01T00:00:05Z'),...options})};
}
test('plan is read-only even with populated existing data and an absent marker',async()=>{const f=fixture();await f.run({mode:'plan'});assert.ok(!f.calls.includes('apply'));assert.ok(f.calls.includes('bookmark'));assert.match(f.logs.join(' '),/2030-01-01T00:00:00.000Z/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('apply requires exact confirmation and reviewed file list',async()=>{for(const options of [{confirmation:'yes'},{quietWindow:false},{files:[...MIGRATIONS,'035_unreviewed.sql']},{files:MIGRATIONS.slice(0,33)}]){const f=fixture();await assert.rejects(f.run(options));assert.equal(f.calls.length,0);}});
test('wrong or shared database, partial history, marker mismatch, unexpected schema or foreign key violation refuse apply',async()=>{
 for(const opts of [{databases:[{name:'production',uuid:id}]},{databases:[{name:'businesscheck-staging',uuid:id},{name:'businesscheck-production',uuid:id}]},{duplicateIdentity:true},{historyCount:31},{historyCount:33},{historyCount:34},{extraTable:true},{marker:{id:1,origin:'https://businesscheck-staging.pages.dev',purpose:'isolated_test_only'}},{marker:{id:1,origin:'https://other.test',purpose:'isolated_test_only'}},{foreignKeys:[{table:'bad'}]}]){
  const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));
 }
});
test('no recovery point or changed counts before apply prevents writes',async()=>{for(const opts of [{bookmark:null},{race:true}]){const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));}});
test('confirmed apply checks ordered history, existing counts, absent marker, new tables, indexes and triggers',async()=>{const f=fixture();await f.run();assert.equal(f.calls.filter(c=>c==='apply').length,1);assert.equal(f.calls.filter(c=>c.includes('d1_migrations ORDER BY')).length,3);assert.match(f.logs.at(-1),/PASS/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('postcheck failure does not retry or attempt destructive recovery',async()=>{for(const opts of [{badAfter:true},{changedAfter:true},{newPopulated:true},{missingTrigger:true},{missingIndex:true}]){const f=fixture(opts);await assert.rejects(f.run());assert.equal(f.calls.filter(c=>c==='apply').length,1);}});

import {fileURLToPath} from 'node:url';
import {cpSync,mkdtempSync,rmSync,appendFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('all reviewed migration bytes match; altered SQL refuses execution',()=>{const source=fileURLToPath(new URL('../database/',import.meta.url));assert.deepEqual(validateMigrationDirectory(source),MIGRATIONS);const dir=mkdtempSync(join(tmpdir(),'bc-prod-hash-'));try{cpSync(source,dir,{recursive:true});appendFileSync(join(dir,MIGRATIONS.at(-1)),'\n-- changed');assert.throws(()=>validateMigrationDirectory(dir),/contents changed/);}finally{rmSync(dir,{recursive:true,force:true});}});

import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
test('real in-memory SQLite 032 to 034 preserves populated production records',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE)');
  function migrate(names){for(const name of names){db.exec(readFileSync(new URL('../database/'+name,import.meta.url),'utf8'));db.prepare('INSERT INTO d1_migrations(name) VALUES (?)').run(name);}}
  migrate(MIGRATIONS.slice(0,32));
  db.exec("INSERT INTO accounts(id,email) VALUES ('fixture','fixture@example.invalid'); INSERT INTO workspaces(id,name) VALUES ('w','Fictional'); INSERT INTO memberships(workspace_id,account_id,role) VALUES ('w','fixture','owner'); INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES ('w','test','{}');");
  let applyCalls=0;
  const client={list:()=>[{name:'businesscheck-production',uuid:id},{name:'businesscheck-staging',uuid:stage}],query:sql=>db.prepare(sql).all(),bookmark:()=> '00000001-00000002-00004e2f-00000000000000000000000000000000',apply:()=>{applyCalls++;migrate(MIGRATIONS.slice(32));}};
  const options={dbId:id,files:[...MIGRATIONS],client,log:()=>{}};
  await upgradeProduction({...options,mode:'plan'});assert.equal(applyCalls,0);
  await upgradeProduction({...options,mode:'apply',confirmation:CONFIRMATION,quietWindow:true});assert.equal(applyCalls,1);
  assert.equal(db.prepare("SELECT payload FROM workspace_documents WHERE workspace_id='w'").get().payload,'{}');
  assert.equal(db.prepare("SELECT email FROM accounts WHERE id='fixture'").get().email,'fixture@example.invalid');
  await assert.rejects(upgradeProduction({...options,mode:'apply',confirmation:CONFIRMATION,quietWindow:true}),/Unexpected migration history/);
  assert.equal(applyCalls,1);
 }finally{db.close();}
});
