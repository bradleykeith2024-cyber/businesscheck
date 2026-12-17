import test from 'node:test';
import assert from 'node:assert/strict';
import {upgradeStaging,CONFIRMATION,MIGRATIONS,EXISTING_TABLES} from '../scripts/staging-upgrade-032.mjs';
const id='00000000-0000-4000-8000-000000000099';
function fixture({databases=[{name:'businesscheck-staging',uuid:id}],historyCount=31,extraTable=false,nonEmpty=false,foreignKeys=[],bookmark='00000001-00000002-00004e2f-00000000000000000000000000000000',badAfter=false,race=false}={}){
 let applied=false,verified=0;const calls=[],logs=[];
 const current=()=>[...EXISTING_TABLES,...(applied?['workspace_deletion_requests']:[]),...(extraTable?['unexpected']:[])].sort();
 const client={
  list(){calls.push('list');return databases;},
  query(sql){
   calls.push(sql);
   if(sql.includes('d1_migrations ORDER BY')){verified++;return MIGRATIONS.slice(0,applied&&!badAfter?32:historyCount).map(name=>({name}));}
   if(sql.includes("type='table'"))return current().map(name=>({name}));
   if(sql.includes('COUNT(*)')){
    const names=[...sql.matchAll(/SELECT '([a-z_]+)' AS name, COUNT\(\*\) AS total FROM \1/g)].map(m=>m[1]);
    assert.ok(names.length>0&&names.length<=8);
    assert.ok(names.every(name=>current().includes(name)));
    return names.map(name=>({name,total:nonEmpty||race&&verified>1?1:0}));
   }
   if(sql.includes('foreign_key_check'))return foreignKeys;
   if(sql.includes("type='index'"))return ['workspace_deletion_history','workspace_deletion_one_pending'].map(name=>({name}));
   throw Error('Unexpected query');
  },
  bookmark(timestamp){calls.push('bookmark');assert.match(timestamp,/Z$/);return bookmark;},
  apply(){calls.push('apply');assert.ok(!applied);applied=true;}
 };
 return {calls,logs,run:(options={})=>upgradeStaging({mode:'apply',confirmation:CONFIRMATION,dbId:id,files:[...MIGRATIONS],client,log:message=>logs.push(message),now:()=>Date.parse('2030-01-01T00:00:05Z'),...options})};
}
test('plan obtains recovery point and is read-only',async()=>{const f=fixture();await f.run({mode:'plan'});assert.ok(!f.calls.includes('apply'));assert.ok(f.calls.includes('bookmark'));assert.match(f.logs.join(' '),/2030-01-01T00:00:00.000Z/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('apply fails without exact confirmation or reviewed file list',async()=>{for(const options of [{confirmation:'yes'},{files:[...MIGRATIONS,'033_unreviewed.sql']},{files:MIGRATIONS.slice(0,31)}]){const f=fixture();await assert.rejects(f.run(options));assert.equal(f.calls.length,0);}});
test('wrong database, partial history, already-applied history, unexpectedly populated tables or foreign keys are refused',async()=>{for(const opts of [{databases:[{name:'production',uuid:id}]},{databases:[{name:'businesscheck-staging',uuid:'other'}]},{historyCount:30},{historyCount:32},{extraTable:true},{nonEmpty:true},{foreignKeys:[{table:'bad'}]}]){const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));}});
test('no recovery point or state changed after preflight prevents writes',async()=>{for(const opts of [{bookmark:null},{race:true}]){const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));}});
test('confirmed apply verifies the exact target before and after and never logs secret bookmark',async()=>{const f=fixture();await f.run();assert.equal(f.calls.filter(c=>c==='apply').length,1);assert.equal(f.calls.filter(c=>c.includes('d1_migrations ORDER BY')).length,3);assert.match(f.logs.at(-1),/PASS/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('postcheck failure does not retry or attempt destructive recovery',async()=>{const f=fixture({badAfter:true});await assert.rejects(f.run());assert.equal(f.calls.filter(c=>c==='apply').length,1);});
