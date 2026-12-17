import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeStaging,CONFIRMATION} from '../scripts/staging-d1.mjs';
const id='00000000-0000-4000-8000-000000000001';
const files=Array.from({length:31},(_,i)=>String(i+1).padStart(3,'0')+'_reviewed.sql');
function fixture({databases=[{name:'businesscheck-staging',uuid:id}],objects=[],badHistory=false,foreignKeys=[],total=0}={}) {
 const calls=[];
 const client={
  list(){calls.push('list');return databases;},
  query(sql){
   calls.push(sql);
   if(sql.includes('sqlite_schema'))return objects;
   if(sql.includes('d1_migrations'))return (badHistory?files.slice(0,-1):files).map(name=>({name}));
   if(sql.includes('foreign_key_check'))return foreignKeys;
   if(sql.includes('COUNT(*)'))return [{total}];
   throw Error('Unexpected query');
  },
  apply(){calls.push('apply');}
 };
 return {calls,run:(extra={})=>initializeStaging({mode:'apply',confirmation:CONFIRMATION,dbId:id,files,client,log(){},...extra})};
}
test('read-only plan performs no migration',async()=>{const f=fixture();await f.run({mode:'plan',confirmation:''});assert.equal(f.calls.length,2);assert.ok(!f.calls.includes('apply'));});
test('apply requires exact confirmation before remote calls',async()=>{const f=fixture();await assert.rejects(f.run({confirmation:'yes'}),/confirmation/);assert.equal(f.calls.length,0);});
test('apply refuses production or wrong staging identity',async()=>{for(const databases of [[{name:'businesscheck-production',uuid:id}],[{name:'businesscheck-staging',uuid:'wrong'}],[{name:'businesscheck-staging',uuid:id},{name:'businesscheck-staging',uuid:'other'}]]){const f=fixture({databases});await assert.rejects(f.run(),/UUID do not match/);assert.ok(!f.calls.includes('apply'));}});
test('apply refuses nonempty or previously migrated database',async()=>{for(const name of ['accounts','d1_migrations']){const f=fixture({objects:[{name,type:'table'}]});await assert.rejects(f.run(),/not fresh/);assert.ok(!f.calls.includes('apply'));}});
test('reviewed migration count and sequence required before queries',async()=>{const f=fixture();await assert.rejects(f.run({files:files.slice(1)}),/31 ordered/);assert.equal(f.calls.length,0);});
test('confirmed staging apply checks history, integrity and empty customer tables',async()=>{const f=fixture();await f.run();assert.equal(f.calls.filter(c=>c==='apply').length,1);assert.equal(f.calls.filter(c=>c.includes('COUNT(*)')).length,4);assert.ok(f.calls[2]==='apply');});
test('failed postchecks stop rather than replaying migrations',async()=>{for(const opts of [{badHistory:true},{foreignKeys:[{table:'x'}]},{total:1}]){const f=fixture(opts);await assert.rejects(f.run());assert.equal(f.calls.filter(c=>c==='apply').length,1);}});
