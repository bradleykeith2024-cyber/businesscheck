import test from 'node:test';
import assert from 'node:assert/strict';
import {upgradeStaging,CONFIRMATION,MIGRATIONS,EXISTING_TABLES} from '../scripts/staging-upgrade-034.mjs';
const id='00000000-0000-4000-8000-000000000034',prod='00000000-0000-4000-8000-000000000001';
const newTables=['live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts'];
const triggers=['live_refund_execution_audit','live_refund_execution_guard','live_refund_execution_no_delete','live_refund_execution_update_guard','live_risk_apply','live_risk_guard','live_risk_immutable_delete','live_risk_immutable_update','live_settlement_guard','live_settlement_immutable_delete','live_settlement_immutable_update'].sort();
function fixture({databases=[{name:'businesscheck-staging',uuid:id},{name:'businesscheck-production',uuid:prod}],historyCount=32,extraTable=false,marker={id:1,origin:'https://businesscheck-staging.pages.dev',purpose:'isolated_test_only'},foreignKeys=[],bookmark='00000001-00000002-00004e2f-00000000000000000000000000000000',badAfter=false,race=false,changedAfter=false,newPopulated=false,missingTrigger=false}={}){
 let applied=false,verified=0;const calls=[],logs=[];
 const current=()=>[...EXISTING_TABLES,...(applied?newTables:[]),...(extraTable?['unexpected']:[])].sort();
 const client={
  list(){calls.push('list');return databases;},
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
   throw Error('Unexpected query');
  },
  bookmark(timestamp){calls.push('bookmark');assert.match(timestamp,/Z$/);return bookmark;},
  apply(){calls.push('apply');assert.ok(!applied);applied=true;}
 };
 return {calls,logs,run:(options={})=>upgradeStaging({mode:'apply',confirmation:CONFIRMATION,dbId:id,files:[...MIGRATIONS],client,log:message=>logs.push(message),now:()=>Date.parse('2030-01-01T00:00:05Z'),...options})};
}
test('plan is read-only even with populated existing data and a valid marker',async()=>{const f=fixture();await f.run({mode:'plan'});assert.ok(!f.calls.includes('apply'));assert.ok(f.calls.includes('bookmark'));assert.match(f.logs.join(' '),/2030-01-01T00:00:00.000Z/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('apply requires exact confirmation and reviewed file list',async()=>{for(const options of [{confirmation:'yes'},{files:[...MIGRATIONS,'035_unreviewed.sql']},{files:MIGRATIONS.slice(0,33)}]){const f=fixture();await assert.rejects(f.run(options));assert.equal(f.calls.length,0);}});
test('wrong or shared database, partial history, marker mismatch, unexpected schema or foreign key violation refuse apply',async()=>{
 for(const opts of [{databases:[{name:'production',uuid:id}]},{databases:[{name:'businesscheck-staging',uuid:id},{name:'businesscheck-production',uuid:id}]},{historyCount:31},{historyCount:33},{historyCount:34},{extraTable:true},{marker:null},{marker:{id:1,origin:'https://other.test',purpose:'isolated_test_only'}},{foreignKeys:[{table:'bad'}]}]){
  const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));
 }
});
test('no recovery point or changed counts before apply prevents writes',async()=>{for(const opts of [{bookmark:null},{race:true}]){const f=fixture(opts);await assert.rejects(f.run());assert.ok(!f.calls.includes('apply'));}});
test('confirmed apply checks ordered history, existing counts, marker, new tables and triggers',async()=>{const f=fixture();await f.run();assert.equal(f.calls.filter(c=>c==='apply').length,1);assert.equal(f.calls.filter(c=>c.includes('d1_migrations ORDER BY')).length,3);assert.match(f.logs.at(-1),/PASS/);assert.ok(!f.logs.join(' ').includes('00004e2f'));});
test('postcheck failure does not retry or attempt destructive recovery',async()=>{for(const opts of [{badAfter:true},{changedAfter:true},{newPopulated:true},{missingTrigger:true}]){const f=fixture(opts);await assert.rejects(f.run());assert.equal(f.calls.filter(c=>c==='apply').length,1);}});
