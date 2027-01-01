// Preparation-only staging binding adapter. REST can read inventory, exact
// schema and recovery metadata; only the independently verified staging D1
// binding can execute the reviewed installer's single atomic batch.
// No CLI, deployed route, credential provisioning or arbitrary SQL entrypoint.
import {CONFIRMATION,planStagingCompletion,installStagingCompletion} from './staging-tax-completion-installer.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digestShape=/^[a-f0-9]{64}$/;
const check=(v,msg)=>{if(!v)throw Error(msg);};
export function createBoundStagingCompletion({dbId,providerReadAdapter,boundDb,physicalBindingVerified,now=Date.now,
 plan=planStagingCompletion,install=installStagingCompletion}={}){
 check(uuid.test(dbId??'')&&providerReadAdapter?.bindingId===dbId&&physicalBindingVerified===true&&
 typeof providerReadAdapter.list==='function'&&typeof providerReadAdapter.bookmark==='function'&&
 providerReadAdapter.db&&boundDb!==providerReadAdapter.db&&typeof boundDb?.prepare==='function'&&typeof boundDb?.batch==='function',
 'Independently verified distinct staging binding and read-only provider adapter required.');
 let batchClaimed=false,applyAllowed=false;
 const guardDb={prepare:sql=>boundDb.prepare(sql),async batch(stmts){
  check(applyAllowed&&!batchClaimed&&Array.isArray(stmts)&&stmts.length>0,'Single reviewed binding batch required.');
  batchClaimed=true;
  // No retry even when the result is ambiguous. The installer performs
  // all schema/state assertions inside the same D1 binding transaction.
  return boundDb.batch(stmts);
 }};
 const bindingAdapter={bindingId:dbId,list:()=>providerReadAdapter.list(),bookmark:t=>providerReadAdapter.bookmark(t),db:guardDb};
 const actualPlan=async adapter=>{
  const r=await plan({dbId,adapter,now});
  check(digestShape.test(r?.digest??'')&&typeof r?.recoveryAt==='string'&&Number.isFinite(Date.parse(r.recoveryAt)),'Unverified staging plan.');
  return r;
 };
 return {
  async plan(){
   check(!batchClaimed&&!applyAllowed,'This operation is consumed.');
   const remote=await actualPlan(providerReadAdapter),bound=await actualPlan(bindingAdapter);
   check(remote.digest===bound.digest,'Provider and physical binding plans differ.');
   return {digest:bound.digest,recoveryAt:bound.recoveryAt};
  },
  async apply({confirmation,planDigest,quietWindowVerified}={}){
   check(!batchClaimed&&!applyAllowed&&confirmation===CONFIRMATION&&digestShape.test(planDigest??'')&&quietWindowVerified===true,
    'Reviewed staging-only plan, confirmation and quiet window required.');
   // Latch the operation before any await; no concurrent invocation.
   applyAllowed=true;
   try{
    const remote=await actualPlan(providerReadAdapter);
    check(remote.digest===planDigest,'Read-only provider plan changed.');
    // The reviewed installer independently checks bound identity, full
    // before-image fingerprint, recovery, quiet window and atomic result.
    const outcome=await install({dbId,adapter:bindingAdapter,confirmation,planDigest,quietWindowVerified,now});
    check(batchClaimed,'No verified binding batch.');
    return outcome;
   }finally{
    // Even a preflight failure is not an automatic retry authorization.
    batchClaimed=true;applyAllowed=false;
   }
  }
 };
}
