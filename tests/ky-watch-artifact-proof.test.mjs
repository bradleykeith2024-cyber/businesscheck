import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WATCH_MODULES,buildReviewedWatchManifest,verifyWatchArtifact} from '../scripts/ky-watch-artifact-proof.mjs';

const version='11111111-1111-1111-1111-111111111111';
function fixture(t){
 const repoRoot=mkdtempSync(join(tmpdir(),'watch-proof-'));
 t.after(()=>rmSync(repoRoot,{recursive:true,force:true}));
  {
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
  return {repoRoot,manifest,expectedReviewedSha:reviewedSha,expectedVersion:version,providerResponse:response};
 }
}
test('exact reviewed Git module bytes pass even with modified working tree',t=>{
 const x=fixture(t);assert.deepEqual(verifyWatchArtifact(x),{verified:true,reason:'exact_module_bytes_only',paymentAllowed:false});
 x.providerResponse.result.modules.reverse();assert.equal(verifyWatchArtifact(x).verified,true);
});
test('noncanonical, omitted, duplicate, injected or changed modules never pass',t=>{
 for(const mutate of [
  x=>x.providerResponse.result.modules.pop(),
  x=>x.providerResponse.result.modules[1]=x.providerResponse.result.modules[0],
  x=>x.providerResponse.result.modules[0].name='extra.js',
  x=>x.providerResponse.result.modules[0].content_type='text/plain',
  x=>x.providerResponse.result.modules[0].content_base64='A'+x.providerResponse.result.modules[0].content_base64.slice(1),
  x=>x.providerResponse.result.modules[0].content_base64+='\n'
 ]){const x=fixture(t);mutate(x);assert.equal(verifyWatchArtifact(x).verified,false);}
});
test('missing/invalid documented envelope, wrong version or entrypoint never pass',t=>{
 for(const mutate of [
  x=>delete x.providerResponse.errors,x=>x.providerResponse.errors={},x=>x.providerResponse.errors=[{}],
  x=>x.providerResponse.success=false,x=>x.providerResponse.result.id='22222222-2222-2222-2222-222222222222',
  x=>x.providerResponse.result.main_module='other.js'
 ]){const x=fixture(t);mutate(x);assert.equal(verifyWatchArtifact(x).verified,false);}
});
test('expected commit, version and manifest must be explicit and exact; never grants payment',t=>{
 for(const mutate of [
  x=>x.expectedReviewedSha='b'.repeat(40),x=>x.expectedVersion='latest',
  x=>x.repoRoot=join(x.repoRoot,'absent'),
  x=>x.expectedReviewedSha='0'.repeat(40)
 ]){const x=fixture(t);mutate(x);const r=verifyWatchArtifact(x);assert.equal(r.verified,false);assert.equal(r.paymentAllowed,false);}
});

test('caller-supplied replacement manifest cannot authenticate altered provider bytes',t=>{
 const x=fixture(t);
 const m=x.providerResponse.result.modules[0],bytes=Buffer.from(m.content_base64,'base64');
 bytes[0]^=1;m.content_base64=bytes.toString('base64');
 x.manifest={...x.manifest,modules:x.manifest.modules.map(e=>e.name===m.name?{...e,sha256:createHash('sha256').update(bytes).digest('hex')}:e)};
 assert.equal(verifyWatchArtifact(x).verified,false);
});
