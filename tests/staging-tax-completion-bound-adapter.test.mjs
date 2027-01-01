import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoundStagingCompletion} from '../scripts/staging-tax-completion-bound-adapter.mjs';
import {CONFIRMATION} from '../scripts/staging-tax-completion-installer.mjs';
const id='00000000-0000-4000-8000-000000000001',digest='a'.repeat(64),at='2026-12-31T12:00:00.000Z';
const applyArgs={confirmation:CONFIRMATION,planDigest:digest,quietWindowVerified:true};
function fixture({remoteDigest=digest,bindingDigest=digest,throwBatch=false}={}){
 const calls=[];
 const remote={bindingId:id,list:async()=>[],bookmark:async()=>'',db:{batch:async()=>{throw Error('REST write must not run')}}};
 const binding={prepare:s=>({sql:s}),batch:async stmts=>{calls.push(['batch',stmts]);if(throwBatch)throw Error('ambiguous test response');return [{success:true}]}};
 const options={dbId:id,providerReadAdapter:remote,boundDb:binding,physicalBindingVerified:true,
  plan:async({adapter})=>{calls.push(adapter===remote?'remote plan':'bound plan');return {digest:adapter===remote?remoteDigest:bindingDigest,recoveryAt:at};},
  install:async({adapter,planDigest})=>{calls.push('install');assert.equal(planDigest,bindingDigest);
   await adapter.db.batch([adapter.db.prepare('reviewed fictional statement')]);return {installed:true}}};
 return {calls,remote,binding,options,adapter:createBoundStagingCompletion(options)};
}
test('requires independently confirmed physical binding and correct distinct read-only provider identity',()=>{
 const f=fixture();for(const patch of [{physicalBindingVerified:false},{dbId:'invalid'},{boundDb:f.remote.db},{providerReadAdapter:{...f.remote,bindingId:'00000000-0000-4000-8000-000000000002'}}])
  assert.throws(()=>createBoundStagingCompletion({...f.options,...patch}),/independently verified/i);
 assert.deepEqual(f.calls,[]);
});
test('plan is read-only, must match provider and binding fingerprints',async()=>{
 const f=fixture();assert.deepEqual(await f.adapter.plan(),{digest,recoveryAt:at});assert.deepEqual(f.calls,['remote plan','bound plan']);
 const mismatch=fixture({bindingDigest:'b'.repeat(64)});await assert.rejects(mismatch.adapter.plan(),/plans differ/);assert.deepEqual(mismatch.calls,['remote plan','bound plan']);
});
test('apply requires review and fresh remote digest; only bound batch can execute once',async()=>{
 const f=fixture();for(const patch of [{confirmation:'RETRY'},{quietWindowVerified:false},{planDigest:'invalid'}])
  await assert.rejects(f.adapter.apply({...applyArgs,...patch}),/reviewed staging/i);
 assert.deepEqual(f.calls,[]);
 const [one,two]=await Promise.allSettled([f.adapter.apply(applyArgs),f.adapter.apply(applyArgs)]);
 assert.equal(one.status,'fulfilled');assert.equal(two.status,'rejected');assert.deepEqual(f.calls,['remote plan','install',['batch',[{sql:'reviewed fictional statement'}]]]);
 await assert.rejects(f.adapter.apply(applyArgs));assert.equal(f.calls.length,3);
 const mismatch=fixture({remoteDigest:'b'.repeat(64)});await assert.rejects(mismatch.adapter.apply(applyArgs),/changed/);assert.deepEqual(mismatch.calls,['remote plan']);
});
test('ambiguous bound batch never retries',async()=>{
 const f=fixture({throwBatch:true});await assert.rejects(f.adapter.apply(applyArgs),/ambiguous/);await assert.rejects(f.adapter.apply(applyArgs));assert.equal(f.calls.filter(x=>Array.isArray(x)&&x[0]==='batch').length,1);
});
