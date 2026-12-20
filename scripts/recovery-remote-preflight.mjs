// Read-only remote recovery preflight. Never migrates, exports, restores or deletes.
import {execFileSync} from 'node:child_process';
import {isAbsolute,resolve,join} from 'node:path';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
export const SOURCE='businesscheck-recovery-source-r3';
export const TARGET='businesscheck-recovery-target';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(ok,message)=>{if(!ok)throw Error(message);};
const blankSchema="SELECT type,name FROM sqlite_schema WHERE name NOT IN ('_cf_KV','sqlite_sequence') ORDER BY type,name";
export async function preflight({sourceId,targetId,client}){
 check(uuid.test(sourceId||'')&&uuid.test(targetId||'')&&sourceId.toLowerCase()!==targetId.toLowerCase(),'Two distinct dedicated recovery UUIDs are required.');
 const databases=await client.list();
 check(Array.isArray(databases),'Database inventory unavailable.');
 for(const [name,id] of [[SOURCE,sourceId],[TARGET,targetId]]){
  const matches=databases.filter(db=>db?.name===name);
  check(matches.length===1&&matches[0].uuid===id,'Dedicated recovery name and UUID mismatch; stop.');
  check(databases.filter(db=>db?.uuid===id).length===1,'Ambiguous database identity; stop.');
 }
 for(const [name,id] of [[SOURCE,sourceId],[TARGET,targetId]]){
  const rows=await client.query(name,id,blankSchema);
  check(Array.isArray(rows)&&rows.length===0,'Recovery database contains application schema or verification failed; stop.');
  const fk=await client.query(name,id,'PRAGMA foreign_key_check');
  check(Array.isArray(fk)&&fk.length===0,'Recovery database foreign-key verification failed; stop.');
 }
 return {verified:true,source:SOURCE,target:TARGET};
}
async function main(){
 const {RECOVERY_SOURCE_ID:sourceId,RECOVERY_TARGET_ID:targetId,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,WRANGLER_BIN:wrangler}=process.env;
 check(/^[0-9a-f]{32}$/i.test(account||'')&&typeof token==='string'&&token.length>0,'Protected account and temporary D1 Read token required.');
 check(typeof wrangler==='string'&&isAbsolute(wrangler),'Pinned Wrangler executable required.');
 check(uuid.test(sourceId||'')&&uuid.test(targetId||'')&&sourceId.toLowerCase()!==targetId.toLowerCase(),'Two distinct dedicated recovery UUIDs are required.');
 const dir=mkdtempSync(join(tmpdir(),'bc-remote-preflight-')),config=join(dir,'wrangler.json');
 try{
 writeFileSync(config,JSON.stringify({name:'bc-remote-recovery-preflight',account_id:account,compatibility_date:'2025-11-01',d1_databases:[{binding:'RECOVERY_SOURCE',database_name:SOURCE,database_id:sourceId},{binding:'RECOVERY_TARGET',database_name:TARGET,database_id:targetId}]}),{mode:0o600});
 const cli=args=>{
  try{return JSON.parse(execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000,env:{...process.env,CI:'true',CLOUDFLARE_SEND_METRICS:'false'}}));}
  catch{throw Error('D1 read-only operation failed; review privately.');}
 };
 const client={
  list:()=>cli(['list','--json']),
  query(name,id,sql){
   // Preflight verified the exact name and ID in the same account. Queries are fixed, read-only SQL.
   check((name===SOURCE&&id===sourceId)||(name===TARGET&&id===targetId),'Unexpected database target.');
   check([blankSchema,'PRAGMA foreign_key_check'].includes(sql),'Unexpected query.');
   const result=cli(['execute',name===SOURCE?'RECOVERY_SOURCE':'RECOVERY_TARGET','--remote','--command',sql,'--json']);
   check(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 verification query failed.');
   return result[0].results;
  }
 };
 await preflight({sourceId,targetId,client});
 console.log('PASS: distinct dedicated recovery source and target, both empty, foreign keys verified. No remote writes; verify they are unbound from all deployments before any future drill.');
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
