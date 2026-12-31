// Read-only preparation adapter for the exact staging tax-completion installer.
// No CLI, deployed route, write capability, provider calls at import time, or credentials.
// Provider REST batching is deliberately NOT exposed until an independently reviewed
// protected adapter and remote array-transaction test are available.
import {STAGING_NAME} from './staging-upgrade-034.mjs';
import {planStagingCompletion} from './staging-tax-completion-installer.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(v,m)=>{if(!v)throw Error(m);};
const integer=v=>Number.isSafeInteger(v);
const root='https://api.cloudflare.com/client/v4/accounts/';

export function createStagingCompletionPlanAdapter({accountId,dbId,token,fetchImpl=fetch}={}){
 check(/^[0-9a-f]{32}$/i.test(accountId??'')&&uuid.test(dbId??'')&&typeof token==='string'&&token.length>0&&!/\s/.test(token),'Protected account, staging identity and read-only credential required.');
 const base=root+accountId+'/d1/database', target=base+'/'+dbId;
 let verified=false;
 async function request(url,method='GET',body){
  try{
   const response=await fetchImpl(url,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   check(response.ok,'Provider failure.');
   const payload=await response.json();
   check(payload?.success===true&&Array.isArray(payload.errors)&&payload.errors.length===0,'Provider failure.');
   return payload;
  }catch{throw Error('Cloudflare read-only preflight request failed; inspect protected configuration privately.');}
 }
 async function list(){
  verified=false;
  const entries=[];let total;
  for(let page=1;page<=50;page++){
   const url=new URL(base);url.searchParams.set('page',String(page));url.searchParams.set('per_page','20');
   const response=await request(url.toString()),rows=response.result,info=response.result_info;
   check(Array.isArray(rows)&&rows.every(r=>typeof r.name==='string'&&uuid.test(r.uuid??''))&&info?.page===page&&info.count===rows.length&&integer(info.total_count)&&info.total_count>=0&&info.per_page===20,'Cannot establish complete provider inventory.');
   if(total===undefined)total=info.total_count;
   check(total===info.total_count,'Inventory changed during preflight.');
   entries.push(...rows.map(({name,uuid})=>({name,uuid})));
   check(entries.length<=total,'Invalid inventory count.');
   if(entries.length===total)break;
   check(rows.length>0,'Incomplete inventory.');
  }
  check(entries.length===total&&new Set(entries.map(r=>r.uuid)).size===entries.length,'Incomplete or duplicate provider inventory.');
  const stage=entries.filter(r=>r.name===STAGING_NAME),prod=entries.filter(r=>r.name==='businesscheck-production');
  check(stage.length===1&&stage[0].uuid===dbId&&prod.length===1&&prod[0].uuid!==dbId,'Exact distinct staging inventory required.');
  verified=true;
  return entries;
 }
 function prepare(sql){
  check(typeof sql==='string'&&(/^SELECT\s/i.test(sql)||sql==='PRAGMA foreign_key_check')&&!/[;]|--|\/\*/.test(sql),'Only single read-only preflight statements are allowed.');
  function bind(...params){
   let i=0;
   // REST parameters are strings. Preserve SQLite integer comparisons such
   // as COUNT(*)=? by explicitly casting safe integer placeholders.
   // The reviewed installer queries do not contain quoted question marks.
   const typed=sql.replace(/\?/g,()=>{
    check(i<params.length,'Missing SQL parameter.');
    const p=params[i++];check(typeof p==='string'||integer(p),'Unsupported preflight parameter.');
    return integer(p)?'CAST(? AS INTEGER)':'?';
   });
   check(i===params.length&&params.length<=100,'Invalid SQL parameter count.');
   return {async all(){
    check(verified,'Provider inventory must be verified before any staging read.');
    const payload=await request(target+'/query','POST',{sql:typed,params:params.map(String)});
    const rows=payload.result;
    check(Array.isArray(rows)&&rows.length===1&&rows[0]?.success===true&&Array.isArray(rows[0].results)&&rows[0]?.meta?.changed_db!==true&&!(rows[0]?.meta?.rows_written>0),'Unexpected read-only result.');
    return {success:true,results:rows[0].results};
   }};
  }
  return {bind,all:()=>bind().all()};
 }
 const adapter={
  bindingId:dbId,
  list,
  db:{prepare,batch:async()=>{throw Error('Read-only adapter: schema apply is deliberately unavailable.');}},
  async bookmark(timestamp){
   check(verified&&typeof timestamp==='string'&&Number.isFinite(Date.parse(timestamp)),'Verified staging identity and recovery timestamp required.');
   const url=new URL(target+'/time_travel/bookmark');url.searchParams.set('timestamp',timestamp);
   const payload=await request(url.toString());
   check(typeof payload.result?.bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(payload.result.bookmark),'Invalid recovery bookmark.');
   return payload.result.bookmark;
  }
 };
 return adapter;
}

export async function planWithProtectedReadOnlyCredential({accountId,dbId,token,fetchImpl,now=Date.now}){
 const adapter=createStagingCompletionPlanAdapter({accountId,dbId,token,fetchImpl});
 return planStagingCompletion({dbId,adapter,now});
}
