import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WATCH_MODULES,buildReviewedWatchManifest,verifyWatchArtifact} from '../scripts/ky-watch-artifact-proof.mjs';

const version='11111111-1111-1111-1111-111111111111';
function fixture(){
 const repoRoot=mkdtempSync(join(tmpdir(),'watch-proof-'));
 try{
  function git(...args){return execFileSync('git',['-C',repoRoot,...args],{stdio:['ignore','pipe','ignore']}).toString().trim()}
  git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
  mkdirSync(join(repoRoot,'server-preparation'));
  const modules=WATCH_MODULES.map(name=>{
   const b=Buffer.from('// fictional '+name+'\nexport const fixture=1;\n');
   writeFileSync(join(repoRoot,'server-preparation',name),b);
   return {name,content_type:'application/javascript+module',content_base64:b.toString('base64')};
  });
  git('add','.');git('commit','-qm','fictional initial commit');
  const reviewedSha=git('rev-parse','HEAD');
  // Uncommitted changes are deliberately ignored; only reviewed Git object bytes count.
  writeFileSync(join(repoRoot,'server-preparation',WATCH_MODULES[0]),'changed');
  const manifest=buildReviewedWatchManifest({repoRoot,reviewedSha});
  const response={success:true,errors:[],result:{id:version,main_module:WATCH_MODULES[0],modules}};
  return {manifest,expectedReviewedSha:reviewedSha,expectedVersion:version,providerResponse:response};
 }finally{rmSync(repoRoot,{recursive:true,force:true});}
}
test('exact reviewed Git module bytes pass even with modified working tree',()=>{
 const x=fixture();assert.deepEqual(verifyWatchArtifact(x),{verified:true,reason:'exact_module_bytes_only',paymentAllowed:false});
 x.providerResponse.result.modules.reverse();assert.equal(verifyWatchArtifact(x).verified,true);
});
test('noncanonical, omitted, duplicate, injected or changed modules never pass',()=>{
 for(const mutate of [
  x=>x.providerResponse.result.modules.pop(),
  x=>x.providerResponse.result.modules[1]=x.providerResponse.result.modules[0],
  x=>x.providerResponse.result.modules[0].name='extra.js',
  x=>x.providerResponse.result.modules[0].content_type='text/plain',
  x=>x.providerResponse.result.modules[0].content_base64='A'+x.providerResponse.result.modules[0].content_base64.slice(1),
  x=>x.providerResponse.result.modules[0].content_base64+='\n'
 ]){const x=fixture();mutate(x);assert.equal(verifyWatchArtifact(x).verified,false);}
});
test('missing/invalid documented envelope, wrong version or entrypoint never pass',()=>{
 for(const mutate of [
  x=>delete x.providerResponse.errors,x=>x.providerResponse.errors={},x=>x.providerResponse.errors=[{}],
  x=>x.providerResponse.success=false,x=>x.providerResponse.result.id='22222222-2222-2222-2222-222222222222',
  x=>x.providerResponse.result.main_module='other.js'
 ]){const x=fixture();mutate(x);assert.equal(verifyWatchArtifact(x).verified,false);}
});
test('expected commit, version and manifest must be explicit and exact; never grants payment',()=>{
 for(const mutate of [
  x=>x.expectedReviewedSha='b'.repeat(40),x=>x.expectedVersion='latest',
  x=>x.manifest={...x.manifest,modules:x.manifest.modules.slice(1)},
  x=>x.manifest={...x.manifest,modules:x.manifest.modules.map((m,i)=>i?m:{...m,sha256:'0'.repeat(64)})}
 ]){const x=fixture();mutate(x);const r=verifyWatchArtifact(x);assert.equal(r.verified,false);assert.equal(r.paymentAllowed,false);}
});
