import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeProduction,TARGET,CONFIRMATION,MIGRATIONS,TABLES,QUERIES,validateMigrationDirectory} from '../scripts/production-d1-initialize.mjs';
import {fileURLToPath} from 'node:url';
import {copyFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const id='00000000-0000-4000-8000-000000000001';
function fixture(opts={}){
 const calls=[];let lists=0,reads=0,applied=false;
 const client={
  list(){calls.push('list');lists++;return opts.drift&&lists===2?[]:opts.databases??[{name:TARGET,uuid:id}];},
  bookmark(){calls.push('bookmark');return opts.bookmark??true;},
  query(sql){
   calls.push(sql);
   if(sql===QUERIES.objects)return opts.objects??(opts.nonemptySecond&&++reads===2?[{name:'accounts'}]:[]);
   if(sql===QUERIES.foreignKeys)return opts.badFk&&applied?[{}]:[];
   if(sql===QUERIES.history)return (opts.badHistory?MIGRATIONS.slice(1):MIGRATIONS).map(name=>({name}));
   if(sql===QUERIES.tables)return (opts.badTables?TABLES:[...TABLES,'d1_migrations'].sort()).map(name=>({name}));
   if(sql===QUERIES.counts){const counts=Object.fromEntries(TABLES.map(t=>[t,0]));if(opts.nonempty)counts.accounts=1;if(opts.badCounts)delete counts.accounts;return [counts];}
   throw Error('Unexpected SQL');
  },
  apply(){calls.push('apply');applied=true;}
 };
 return {calls,run:(extra={})=>initializeProduction({dbId:id,confirmation:CONFIRMATION,unbound:true,files:MIGRATIONS,client,log(){},...extra})};
}
test('matches immutable reviewed 032-era migration contents and refuses newer inventory',()=>{
 const source=fileURLToPath(new URL('../database/',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'bc-reviewed-32-'));
 try{
  for(const name of MIGRATIONS)copyFileSync(join(source,name),join(dir,name));
  assert.deepEqual(validateMigrationDirectory(dir),MIGRATIONS);
  // The historical production initializer must never apply an unreviewed
  // incremental migration just because it appears in the repository.
  assert.throws(()=>validateMigrationDirectory(source),/Unexpected migration inventory/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('explicit scope and ordered files required before contacting provider',async()=>{
 for(const change of [{confirmation:'yes'},{unbound:false},{dbId:'bad'},{files:MIGRATIONS.slice(1)}]){
  const f=fixture();await assert.rejects(f.run(change));assert.equal(f.calls.length,0);
 }
});
test('rejects staging, ambiguous identity and prior schema before apply',async()=>{
 for(const opts of [{databases:[{name:'businesscheck-staging',uuid:id}]},{databases:[{name:TARGET,uuid:id},{name:'other',uuid:id}]},{objects:[{name:'d1_migrations'}]},{bookmark:false},{drift:true},{nonemptySecond:true}]){
  const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));
 }
});
test('one apply only after two fresh preflights and recovery point',async()=>{
 const f=fixture();await f.run();assert.equal(f.calls.filter(c=>c==='apply').length,1);
 assert.deepEqual(f.calls.slice(0,8),['list',QUERIES.objects,QUERIES.foreignKeys,'bookmark','list',QUERIES.objects,QUERIES.foreignKeys,'apply']);
});
test('postchecks require exact migration history, tables, integrity, and empty rows without replay',async()=>{
 for(const opts of [{badHistory:true},{badFk:true},{badTables:true},{nonempty:true},{badCounts:true}]){
  const f=fixture(opts);await assert.rejects(f.run());assert.equal(f.calls.filter(c=>c==='apply').length,1);
 }
});
