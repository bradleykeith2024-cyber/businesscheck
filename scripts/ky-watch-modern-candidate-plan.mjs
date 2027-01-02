/**
 * Credential-free candidate body builder and GET-only preflight/verification.
 * No upload/deploy endpoint, no secret retrieval, no runtime gate changes.
 */
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import {WATCH_MODULES,buildReviewedWatchManifest,verifyWatchArtifact} from './ky-watch-artifact-proof.mjs';

const worker='businesscheck-ky-monitor-watch-clock';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const fixedAccount=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const reject=reason=>({verified:false,reason,paymentAllowed:false});
const sort=a=>a.sort((x,y)=>x[0].localeCompare(y[0]));
function expectedBindings(account,db){
 return sort([['KY_CLOCK_ENABLED','plain_text','false'],['KY_CLOCK_ROLE','plain_text','watch'],
  ['KY_CLOCK_TOKEN','secret_text'],['KY_OUTAGE_DB','d1',db],
  ['KY_OUTAGE_EMAIL_ACCOUNT','plain_text',account],['KY_OUTAGE_WATCH_ENABLED','plain_text','false']]);
}
function normalize(bindings){
 if(!Array.isArray(bindings))throw Error('binding');
 const names=new Set();
 return sort(bindings.map(x=>{
  if(!obj(x)||typeof x.name!=='string'||names.has(x.name))throw Error('binding');
  names.add(x.name);
  if(x.type==='secret_text'){
   if(Object.hasOwn(x,'text')||Object.hasOwn(x,'value'))throw Error('secret');
   return [x.name,x.type];
  }
  if(x.type==='plain_text'&&typeof x.text==='string')return [x.name,x.type,x.text];
  if(x.type==='d1'){
   if(x.id!==undefined&&x.database_id!==undefined&&x.id!==x.database_id)throw Error('binding');
   if(uuid(x.id??x.database_id))return [x.name,x.type,x.id??x.database_id];
  }
  throw Error('binding');
 }));
}
function configMatches(value,account,db,{modern=false}={}){
 try{
  return obj(value)&&value.compatibility_date==='2026-12-05'&&
   (modern&&value.compatibility_flags===undefined||Array.isArray(value.compatibility_flags)&&value.compatibility_flags.length===0)&&
   isDeepStrictEqual(normalize(value.bindings),expectedBindings(account,db));
 }catch{return false;}
}
function exactActive(v,version){
 const rows=v?.deployments;
 if(!Array.isArray(rows)||!rows.length||!rows.every(x=>obj(x)&&Number.isFinite(Date.parse(x.created_on))))return false;
 const sorted=[...rows].sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on));
 return (sorted.length===1||Date.parse(sorted[0].created_on)>Date.parse(sorted[1].created_on))&&
 Array.isArray(sorted[0].versions)&&sorted[0].versions.length===1&&
 sorted[0].versions[0].version_id===version&&sorted[0].versions[0].percentage===100;
}
const configValid=({account,db,prior,token})=>fixedAccount(account)&&uuid(db)&&uuid(prior)&&typeof token==='string'&&token.length>=30;
function getOnly({account,token,fetcher}){
 const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/';
 return async (path,label)=>{
  try{
   const r=await fetcher(base+path,{method:'GET',headers:{Authorization:'Bearer '+token},
    redirect:'error',signal:AbortSignal.timeout(15000)});
   if(!r.ok||r.redirected)throw Error();
   const b=await r.json();
   if(!obj(b)||b.success!==true||!Array.isArray(b.errors)||b.errors.length||!obj(b.result))throw Error();
   return b;
  }catch{throw new Error(label);}
 };
}
export async function inspectDisabledWatch({account,db,prior,token,fetcher=fetch}={}){
 if(!configValid({account,db,prior,token}))return reject('invalid_pins');
 const get=getOnly({account,token,fetcher});
 try{
  const active=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(!exactActive(active.result,prior))return reject('active_pin_mismatch');
  // The documented direct latest endpoint makes list pagination/order redundant.
  // Still require the same strict envelope and exact UUID; never accept latest as an ID.
  const latest=await get('workers/'+worker+'/versions/latest','latest_read_unverified');
  if(latest.result.id!==prior||!configMatches(latest.result,account,db,{modern:true}))return reject('latest_pin_or_config_mismatch');
  const settings=await get('scripts/'+worker+'/settings','settings_read_unverified');
  if(!configMatches(settings.result,account,db))return reject('settings_mismatch');
  return {verified:true,reason:'disabled_prior_metadata_only',paymentAllowed:false};
 }catch(e){return reject(['active_read_unverified','latest_read_unverified','settings_read_unverified'].includes(e.message)?e.message:'read_unverified');}
}
export function buildDisabledWatchCandidate({repoRoot,reviewedSha,account,db,prior}={}){
 if(!fixedAccount(account)||!uuid(db)||!uuid(prior))throw Error('invalid candidate pins');
 const manifest=buildReviewedWatchManifest({repoRoot,reviewedSha});
 const modules=WATCH_MODULES.map(name=>({name,content_type:'application/javascript+module',
  content_base64:execFileSync('git',['-C',repoRoot,'show',reviewedSha+':server-preparation/'+name],{stdio:['ignore','pipe','ignore'],maxBuffer:1024*1024}).toString('base64')}));
 const proof=verifyWatchArtifact({repoRoot,expectedReviewedSha:reviewedSha,expectedVersion:prior,
  providerResponse:{success:true,errors:[],result:{id:prior,main_module:manifest.mainModule,modules}}});
 if(!proof.verified)throw Error('candidate bytes unverified');
 return {main_module:manifest.mainModule,compatibility_date:'2026-12-05',compatibility_flags:[],
  bindings:expectedBindings(account,db).map(([name,type,value])=>type==='secret_text'?
   {name,type:'inherit',version_id:prior}:type==='plain_text'?{name,type,text:value}:{name,type,id:value}),
  modules};
}
// Metadata-only readback after an independently authorized upload. Deliberately
// does not retrieve content or stand in for independent candidate byte proof.
export async function inspectUndeployedWatchMetadata({account,db,prior,candidate,token,fetcher=fetch}={}){
 if(!configValid({account,db,prior,token})||!uuid(candidate)||candidate===prior)return reject('invalid_pins');
 const get=getOnly({account,token,fetcher});
 try{
  const active=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(!exactActive(active.result,prior))return reject('active_pin_mismatch');
  const latest=await get('workers/'+worker+'/versions/latest','latest_read_unverified');
  if(latest.result.id!==candidate||!configMatches(latest.result,account,db,{modern:true}))return reject('latest_pin_or_config_mismatch');
  const settings=await get('scripts/'+worker+'/settings','settings_read_unverified');
  if(!configMatches(settings.result,account,db))return reject('settings_mismatch');
  const final=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(!exactActive(final.result,prior))return reject('active_pin_mismatch');
  return {verified:true,reason:'undeployed_candidate_metadata_only',paymentAllowed:false};
 }catch(e){return reject(['active_read_unverified','latest_read_unverified','settings_read_unverified'].includes(e.message)?e.message:'read_unverified');}
}
export async function inspectUndeployedWatchCandidate({repoRoot,reviewedSha,account,db,prior,candidate,token,fetcher=fetch}={}){
 if(!configValid({account,db,prior,token})||!uuid(candidate)||candidate===prior)return reject('invalid_pins');
 try{
  buildReviewedWatchManifest({repoRoot,reviewedSha});
 }catch{return reject('reviewed_commit_unavailable');}
 const get=getOnly({account,token,fetcher});
 try{
  const active=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(!exactActive(active.result,prior))return reject('active_pin_mismatch');
  const latest=await get('workers/'+worker+'/versions/latest','latest_read_unverified');
  if(latest.result.id!==candidate||!configMatches(latest.result,account,db,{modern:true}))return reject('latest_pin_or_config_mismatch');
  const version=await get('workers/'+worker+'/versions/'+candidate+'?include=modules','candidate_read_unverified');
  if(version.result.id!==candidate||!configMatches(version.result,account,db,{modern:true}))return reject('candidate_config_mismatch');
  if(!verifyWatchArtifact({repoRoot,expectedReviewedSha:reviewedSha,expectedVersion:candidate,providerResponse:version}).verified)
   return reject('candidate_code_mismatch');
  const settings=await get('scripts/'+worker+'/settings','settings_read_unverified');
  if(!configMatches(settings.result,account,db))return reject('settings_mismatch');
  const final=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(!exactActive(final.result,prior))return reject('active_pin_mismatch');
  return {verified:true,reason:'undeployed_candidate_bytes_and_metadata_only',paymentAllowed:false};
 }catch(e){return reject(['active_read_unverified','latest_read_unverified','candidate_read_unverified','settings_read_unverified'].includes(e.message)?e.message:'read_unverified');}
}

// Independent active-version proof after an owner-confirmed separate promotion.
// Resolve the full UUID from the authoritative active deployment, with the
// independently observed dashboard prefix and rollout second as trust anchors.
export async function inspectPromotedDisabledWatch({repoRoot,reviewedSha,account,db,prior,expectedPrefix,expectedRollout,token,fetcher=fetch}={}){
 if(!configValid({account,db,prior,token})||typeof expectedPrefix!=='string'||!/^[0-9a-f]{8}$/.test(expectedPrefix)||
    typeof expectedRollout!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(expectedRollout)||
    !Number.isFinite(Date.parse(expectedRollout)))return reject('invalid_pins');
 try{buildReviewedWatchManifest({repoRoot,reviewedSha});}catch{return reject('reviewed_commit_unavailable');}
 const get=getOnly({account,token,fetcher});
 const pinnedActive=result=>{
  const rows=result?.deployments;
  if(!Array.isArray(rows)||!rows.length)return null;
  const newest=[...rows].sort((a,b)=>Date.parse(b?.created_on)-Date.parse(a?.created_on))[0];
  const id=newest?.versions?.[0]?.version_id;
  if(!uuid(id)||id===prior||!id.startsWith(expectedPrefix+'-')||!exactActive(result,id)||
    Math.floor(Date.parse(newest.created_on)/1000)!==Date.parse(expectedRollout)/1000)return null;
  return id;
 };
 try{
  const active=await get('scripts/'+worker+'/deployments','active_read_unverified');
  const candidate=pinnedActive(active.result);
  if(!candidate)return reject('active_rollout_pin_mismatch');
  const latest=await get('workers/'+worker+'/versions/latest','latest_read_unverified');
  if(latest.result.id!==candidate||!configMatches(latest.result,account,db,{modern:true}))return reject('latest_pin_or_config_mismatch');
  const detail=await get('workers/'+worker+'/versions/'+candidate+'?include=modules','candidate_read_unverified');
  if(detail.result.id!==candidate||!configMatches(detail.result,account,db,{modern:true}))return reject('candidate_config_mismatch');
  if(!verifyWatchArtifact({repoRoot,expectedReviewedSha:reviewedSha,expectedVersion:candidate,providerResponse:detail}).verified)
   return reject('candidate_code_mismatch');
  const settings=await get('scripts/'+worker+'/settings','settings_read_unverified');
  if(!configMatches(settings.result,account,db))return reject('settings_mismatch');
  const endLatest=await get('workers/'+worker+'/versions/latest','latest_read_unverified');
  if(endLatest.result.id!==candidate||!configMatches(endLatest.result,account,db,{modern:true}))return reject('latest_pin_or_config_mismatch');
  const endActive=await get('scripts/'+worker+'/deployments','active_read_unverified');
  if(pinnedActive(endActive.result)!==candidate)return reject('active_rollout_pin_mismatch');
  return {verified:true,reason:'promoted_disabled_bytes_and_metadata_only',candidate,paymentAllowed:false};
 }catch(e){return reject(['active_read_unverified','latest_read_unverified','candidate_read_unverified','settings_read_unverified'].includes(e.message)?e.message:'read_unverified');}
}
