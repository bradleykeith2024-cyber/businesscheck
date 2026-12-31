import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStagingCompletionPlanAdapter as make} from '../scripts/staging-tax-completion-plan-adapter.mjs';

const accountId='1'.repeat(32),dbId='00000000-0000-4000-8000-000000000001',prodId='00000000-0000-4000-8000-000000000002';
const token='fictional-credential-not-valid';
const base='https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database';
const stage={name:'businesscheck-staging',uuid:dbId},production={name:'businesscheck-production',uuid:prodId};
const bookmark='00000001-00000002-00004e2f-00000000000000000000000000000000';
const envelope=result=>({success:true,errors:[],result});
function fixture({inventory=[stage,production],error=false,changed=false}={}){
 const requests=[];
 const fetchImpl=async(url,options)=>{
  requests.push({url,method:options.method,body:options.body&&JSON.parse(options.body)});
  assert.equal(options.headers.Authorization,'Bearer '+token);
  assert.equal(options.redirect,'error');
  if(error)throw Error('secret '+token);
  const p=new URL(url);
  if(p.pathname.endsWith('/d1/database')){
   const page=Number(p.searchParams.get('page'));
   const result=inventory.slice((page-1)*20,page*20);
   return {ok:true,json:async()=>({...envelope(result),result_info:{page,per_page:20,count:result.length,total_count:inventory.length}})};
  }
  assert.ok(url.startsWith(base+'/'+dbId+'/'));
  if(p.pathname.endsWith('/time_travel/bookmark'))return {ok:true,json:async()=>envelope({bookmark})};
  assert.equal(p.pathname,new URL(base+'/'+dbId+'/query').pathname);
  return {ok:true,json:async()=>envelope([{success:true,results:[{n:1}],meta:{changed_db:changed,rows_written:changed?1:0}}])};
 };
 let adapter=make({accountId,dbId,token,fetchImpl});return {adapter,requests};
}
test('rejects queries and bookmarks before exact staging inventory',async()=>{
 const {adapter,requests}=fixture();
 await assert.rejects(adapter.db.prepare('SELECT 1').all(),/inventory/);
 await assert.rejects(adapter.bookmark(new Date().toISOString()),/identity/);
 assert.equal(requests.length,0);
});
test('verifies full paginated inventory; read-only typed parameters and bookmark use exact staging id',async()=>{
 const extras=Array.from({length:20},(_,i)=>({name:'fictional-lab-'+i,uuid:'00000000-0000-4000-8000-'+String(i+100).padStart(12,'0')}));
 const {adapter,requests}=fixture({inventory:[...extras,stage,production]});
 assert.equal((await adapter.list()).length,22);
 assert.equal(requests.length,2);
 assert.deepEqual(await adapter.db.prepare('SELECT COUNT(*)=? AS n FROM payment_ledger WHERE state=?').bind(1,'open').all(),{success:true,results:[{n:1}]});
 assert.deepEqual(requests[2],{url:base+'/'+dbId+'/query',method:'POST',body:{sql:'SELECT COUNT(*)=CAST(? AS INTEGER) AS n FROM payment_ledger WHERE state=?',params:['1','open']}});
 assert.equal(await adapter.bookmark('2026-12-30T00:00:00.000Z'),bookmark);
 assert.ok(requests[3].url.includes('/'+dbId+'/time_travel/bookmark?timestamp='));
 assert.throws(()=>adapter.db.prepare('UPDATE payment_ledger SET gross_minor=0'),/read-only/);
 assert.throws(()=>adapter.db.prepare('SELECT 1; DELETE FROM accounts'),/read-only/);
 await assert.rejects(adapter.db.batch([]),/unavailable/);
 assert.equal(requests.length,4);
});
test('wrong or incomplete inventory, anomalous provider response and request failure fail closed',async()=>{
 for(const inventory of [[production],[{...stage,uuid:prodId},production],[stage,stage,production]]){
  const {adapter,requests}=fixture({inventory});
  await assert.rejects(adapter.list());
  await assert.rejects(adapter.db.prepare('SELECT 1').all(),/inventory/);
  assert.equal(requests.length,1);
 }
 const {adapter}=fixture({changed:true});
 await adapter.list();
 await assert.rejects(adapter.db.prepare('SELECT 1').all(),/Unexpected read-only result/);
 const bad=fixture({error:true});
 await assert.rejects(bad.adapter.list(),e=>!e.message.includes(token)&&/preflight request failed/.test(e.message));
});
