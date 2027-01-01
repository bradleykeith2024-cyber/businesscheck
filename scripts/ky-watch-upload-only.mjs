/**
 * One-shot existing watcher version creation, explicitly deploy=false.
 * No deployment, activation, database, email, or content-read route.
 * Any ambiguous upload is terminal: inspect the dashboard; do not retry.
 */
import {execFileSync} from 'node:child_process';
import {buildDisabledWatchCandidate,inspectDisabledWatch,inspectUndeployedWatchMetadata} from './ky-watch-modern-candidate-plan.mjs';

export const UPLOAD_CONFIRMATION='CREATE_UNDEPLOYED_WATCH_VERSION_ONCE';
const worker='businesscheck-ky-monitor-watch-clock';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const failed=(reason,postAttempted=false)=>({verified:false,reason,postAttempted,paymentAllowed:false});

export async function uploadDisabledWatchOnce({repoRoot,reviewedSha,account,db,prior,token,confirmation,fetcher=fetch}={}){
 if(confirmation!==UPLOAD_CONFIRMATION||typeof reviewedSha!=='string'||!/^[a-f0-9]{40}$/.test(reviewedSha)||
   !/^[a-f0-9]{32}$/.test(account??'')||!uuid(db)||!uuid(prior)||typeof token!=='string'||token.length<30)
  return failed('invalid_upload_pins');
 let body;
 try{
  if(execFileSync('git',['-C',repoRoot,'rev-parse','HEAD'],{stdio:['ignore','pipe','ignore']}).toString().trim()!==reviewedSha)
   return failed('reviewed_head_mismatch');
  body=buildDisabledWatchCandidate({repoRoot,reviewedSha,account,db,prior});
 }catch{return failed('reviewed_candidate_unavailable');}
 const opts={account,db,prior,token,fetcher};
 const pre=await inspectDisabledWatch(opts);
 if(!pre.verified||pre.paymentAllowed!==false)return failed('prior_preflight_unverified');
 // The sole mutating API request; version creation is explicitly non-deploying.
 // Exact UUID inheritance is in the internally built, Git-derived body.
 // No caller-provided endpoint/body, no redirects, no fallback, no retry.
 let candidate;
 try{
  const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/workers/'+worker+'/versions?deploy=false';
  const r=await fetcher(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!r.ok||r.redirected)return failed('upload_response_unverified_stop',true);
  const b=await r.json();
  if(!obj(b)||b.success!==true||!Array.isArray(b.errors)||b.errors.length||!obj(b.result)||
   !uuid(b.result.id)||b.result.id===prior)return failed('upload_receipt_unverified_stop',true);
  candidate=b.result.id;
 }catch{return failed('upload_outcome_ambiguous_stop',true);}
 const after=await inspectUndeployedWatchMetadata({...opts,candidate});
 if(!after.verified||after.paymentAllowed!==false)return failed('uploaded_metadata_unverified_stop',true);
 // ID is for the caller's independent, private dashboard pin. The workflow
 // prints only the redacted verdict; it does not emit an ID or response body.
 return {verified:true,reason:'uploaded_undeployed_metadata_only',postAttempted:true,candidateId:candidate,paymentAllowed:false};
}
