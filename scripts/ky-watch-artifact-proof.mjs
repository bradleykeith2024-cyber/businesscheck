/**
 * Offline-only proof of exact existing-watch code bytes against a reviewed Git commit.
 * Not a deployment, API client, active-version check, or permission/health proof.
 */
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

export const WATCH_MODULES=Object.freeze([
 'ky-monitor-watch-clock.js','ky-monitor-clock-worker.js','ky-monitor-scheduled-client.js',
 'ky-heartbeat-run-coverage.js','ky-heartbeat-outage-watch.js'
]);
const main=WATCH_MODULES[0];
const sha=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=reason=>Object.freeze({verified:false,reason,paymentAllowed:false});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);

export function buildReviewedWatchManifest({repoRoot,reviewedSha}={}){
 if(typeof repoRoot!=='string'||!repoRoot||!sha(reviewedSha))throw Error('Invalid reviewed revision input');
 const git=(args)=>execFileSync('git',['-C',repoRoot,...args],{stdio:['ignore','pipe','ignore'],maxBuffer:1024*1024});
 if(git(['rev-parse','--verify',reviewedSha+'^{commit}']).toString('utf8').trim()!==reviewedSha)
  throw Error('Exact reviewed commit unavailable');
 return Object.freeze({
  schema:1,reviewedSha,mainModule:main,
  modules:Object.freeze(WATCH_MODULES.map(name=>{
   const bytes=git(['show',reviewedSha+':server-preparation/'+name]);
   if(!bytes.length)throw Error('Reviewed module empty');
   return Object.freeze({name,contentType:'application/javascript+module',size:bytes.length,sha256:hash(bytes)});
  }))
 });
}

function verifyArtifactAgainstManifest({manifest,expectedReviewedSha,expectedVersion,providerResponse}={}){
 try{
  if(!sha(expectedReviewedSha)||!uuid(expectedVersion)||!object(manifest)||manifest.schema!==1||
    manifest.reviewedSha!==expectedReviewedSha||manifest.mainModule!==main||!Array.isArray(manifest.modules)||
    manifest.modules.length!==WATCH_MODULES.length)return fail('manifest_invalid');
  const expected=new Map();
  for(const m of manifest.modules){
   if(!object(m)||!WATCH_MODULES.includes(m.name)||expected.has(m.name)||
     m.contentType!=='application/javascript+module'||!Number.isSafeInteger(m.size)||m.size<=0||
     m.size>1024*1024||typeof m.sha256!=='string'||!/^[0-9a-f]{64}$/.test(m.sha256))
    return fail('manifest_invalid');
   expected.set(m.name,m);
  }
  // Require the documented modern endpoint JSON envelope; never accept a missing errors array.
  if(!object(providerResponse)||providerResponse.success!==true||
    !Array.isArray(providerResponse.errors)||providerResponse.errors.length!==0||
    !object(providerResponse.result))return fail('provider_envelope_unverified');
  const result=providerResponse.result;
  if(result.id!==expectedVersion||result.main_module!==main)return fail('version_identity_unverified');
  if(!Array.isArray(result.modules)||result.modules.length!==expected.size)return fail('module_set_unverified');
  const seen=new Set();
  for(const m of result.modules){
   if(!object(m)||!expected.has(m.name)||seen.has(m.name))return fail('module_set_unverified');
   seen.add(m.name);
   const expectedModule=expected.get(m.name),encoded=m.content_base64;
   if(m.content_type!==expectedModule.contentType||typeof encoded!=='string'||
      encoded.length!==4*Math.ceil(expectedModule.size/3))return fail('module_content_unverified');
   const bytes=Buffer.from(encoded,'base64');
   if(bytes.toString('base64')!==encoded||bytes.length!==expectedModule.size||
     hash(bytes)!==expectedModule.sha256)return fail('module_content_unverified');
  }
  return Object.freeze({verified:true,reason:'exact_module_bytes_only',paymentAllowed:false});
 }catch{return fail('artifact_proof_unavailable');}
}

// Derive the manifest internally from the reviewed Git object. Never accept a
// manifest supplied by the provider or a caller as an independent trust anchor.
export function verifyWatchArtifact({repoRoot,expectedReviewedSha,expectedVersion,providerResponse}={}){
 try{
  const manifest=buildReviewedWatchManifest({repoRoot,reviewedSha:expectedReviewedSha});
  return verifyArtifactAgainstManifest({manifest,expectedReviewedSha,expectedVersion,providerResponse});
 }catch{return fail('reviewed_revision_unavailable');}
}
