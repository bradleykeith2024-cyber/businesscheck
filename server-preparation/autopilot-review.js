// Server-only. No provider bindings, fetch, messages, task approvals or publishing.
import {sandboxMarkerVerified} from './sandbox-access.js';
import {isSandboxOrigin} from './stripe-return-url.js';
import {pilotEmailList,pilotOptionalServiceFlags} from './pilot-admission.js';
import {readDocument,updateDocument} from './workspace-access.js';
import {validGrowthState,evaluateGrowth,recordGrowthReview} from '../growth-engine.js';
import {snapshotFromDocuments} from '../growth-snapshot.js';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function reviewTargets(raw){
 try{
  const list=JSON.parse(raw);
  if(!Array.isArray(list)||list.length<1||list.length>3||list.some(t=>!t||Object.keys(t).length!==2||!id(t.workspace)||!id(t.owner))||new Set(list.map(t=>t.workspace)).size!==list.length)return null;
  return list;
 }catch{return null;}
}
function payload(doc){
 if(!doc)return null;
 if(typeof doc.payload!=='string'||doc.payload.length>1000000||!Number.isSafeInteger(doc.revision)||doc.revision<1||doc.revision>=Number.MAX_SAFE_INTEGER)throw Error('Invalid record');
 return {payload:JSON.parse(doc.payload),revision:doc.revision};
}
export async function runStagingReviews(env,scheduledTime,now=Date.now()){
 const report={enabled:false,reviewed:0,skipped:0,conflicts:0,failed:0};
 const origin=env.PAYMENT_SANDBOX_ORIGIN,targets=reviewTargets(env.AUTOPILOT_STAGING_TARGETS),emails=pilotEmailList(env);
 if(env.AUTOPILOT_STAGING_ENABLED!=='true'||env.CUSTOMER_AUTH_ENABLED!=='true'||env.CUSTOMER_PILOT_ENABLED!=='true'||env.CUSTOMER_EXTERNAL_PILOT_ENABLED==='true'||!isSandboxOrigin(origin)||!targets||!emails||Object.values(pilotOptionalServiceFlags(env)).some(Boolean)||!Number.isSafeInteger(scheduledTime)||!Number.isSafeInteger(now)||scheduledTime<0||now>8640000000000000||now<scheduledTime||now-scheduledTime>=86400000)return report;
 const day=new Date(scheduledTime).toISOString().slice(0,10);
 if(new Date(now).toISOString().slice(0,10)!==day||!await sandboxMarkerVerified(env.DB,origin))return report;
 report.enabled=true;
 for(const {workspace,owner} of targets){
  try{
   const membership=await env.DB.prepare("SELECT a.email FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.workspace_id=? AND m.account_id=? AND m.role='owner'").bind(workspace,owner).first();
   if(!membership||!emails.includes(String(membership.email).toLowerCase())){report.skipped++;continue;}
   const growth=payload(await readDocument(env.DB,owner,workspace,'growth'));
   if(!growth||!validGrowthState(growth.payload)||(!growth.payload.autopilot||growth.payload.scheduledReview!==true)||(growth.payload.reviews||[]).some(r=>r.day>=day)){report.skipped++;continue;}
   const records=await Promise.all(['customers','drafts','performance'].map(async key=>payload(await readDocument(env.DB,owner,workspace,key))));
   const result=evaluateGrowth(snapshotFromDocuments(...records,day),growth.payload,day);
   const next=recordGrowthReview(growth.payload,result,new Date(now),day);
   if(!validGrowthState(next))throw Error('Invalid result');
   // Owner-only compare-and-swap: a simultaneous pause/manual review/edit wins.
   if(await updateDocument(env.DB,owner,workspace,'growth',next,growth.revision))report.reviewed++;
   else report.conflicts++;
  }catch{report.failed++;}
 }
 return report;
}
