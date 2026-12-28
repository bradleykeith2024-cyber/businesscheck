// Owner-authorized incremental upgrade of the populated isolated staging DB only.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MIGRATIONS as BASE_MIGRATIONS,EXISTING_TABLES as BASE_TABLES} from './staging-upgrade-032.mjs';
export const STAGING_NAME='businesscheck-staging';
export const CONFIRMATION='UPGRADE businesscheck-staging TO 034';
export const MIGRATIONS=Object.freeze([...BASE_MIGRATIONS,'033_live_payment_risk_reserve.sql','034_live_refund_execution.sql']);
export const EXISTING_TABLES=Object.freeze([...BASE_TABLES,'workspace_deletion_requests'].sort());
const ADDED_TABLES=['live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts'];
const ADDED_TRIGGERS=['live_refund_execution_audit','live_refund_execution_guard','live_refund_execution_no_delete','live_refund_execution_update_guard','live_risk_apply','live_risk_guard','live_risk_immutable_delete','live_risk_immutable_update','live_settlement_guard','live_settlement_immutable_delete','live_settlement_immutable_update'].sort();
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(condition,message)=>{if(!condition)throw new Error(message);};
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
async function verify(client,upgraded){
 const history=await client.query('SELECT name FROM d1_migrations ORDER BY id');
 check(same(history?.map(r=>r.name),MIGRATIONS.slice(0,upgraded?34:32)),'Unexpected migration history; stop without applying.');
 const names=await client.query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN ('_cf_KV','sqlite_sequence','d1_migrations') ORDER BY name");
 const expected=[...EXISTING_TABLES,...(upgraded?ADDED_TABLES:[])].sort();
 check(same(names?.map(r=>r.name),expected),'Unexpected schema; stop without applying.');
 const markers=await client.query('SELECT id,origin,purpose FROM payment_sandbox_environment');
 check(Array.isArray(markers)&&markers.length===1&&markers[0].id===1&&markers[0].origin==='https://businesscheck-staging.pages.dev'&&markers[0].purpose==='isolated_test_only','Exact staging marker required.');
 const counts=[];
 for(const name of expected){
  const rows=await client.query("SELECT '"+name+"' AS name, COUNT(*) AS total FROM "+name);
  check(Array.isArray(rows)&&rows.length===1&&rows[0].name===name&&Number.isSafeInteger(rows[0].total)&&rows[0].total>=0,'Unable to verify record counts.');
  if(ADDED_TABLES.includes(name))check(rows[0].total===0,'New refund tables unexpectedly populated.');
  else counts.push(rows[0].total);
 }
 const foreignKeys=await client.query('PRAGMA foreign_key_check');
 check(Array.isArray(foreignKeys)&&foreignKeys.length===0,'Foreign key integrity check failed.');
 if(upgraded){
  const triggers=await client.query("SELECT name FROM sqlite_schema WHERE type='trigger' AND tbl_name IN ('live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts') ORDER BY name");
  check(same(triggers?.map(r=>r.name),ADDED_TRIGGERS),'New migration trigger check failed.');
 }
 return counts;
}
export async function upgradeStaging({mode,confirmation,dbId,files,client,log=console.log,now=()=>Date.now()}){
 check(mode==='plan'||mode==='apply','Invalid staging operation.');
 check(mode!=='apply'||confirmation===CONFIRMATION,'Explicit staging migration 034 confirmation required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Verified staging UUID required.');
 check(same(files,MIGRATIONS),'Only exact 34 reviewed migrations supported. Stop for schema review.');
 const databases=await client.list();
 check(Array.isArray(databases),'Could not verify database identity.');
 const staging=databases.filter(db=>db?.name===STAGING_NAME),prod=databases.filter(db=>db?.name==='businesscheck-production');
 check(staging.length===1&&staging[0].uuid===dbId&&prod.length===1&&uuidPattern.test(prod[0].uuid??'')&&prod[0].uuid!==dbId,'Distinct staging and production database identity required.');
 const baseline=await verify(client,false);
 const timestamp=new Date(now()-5000).toISOString();
 const bookmark=await client.bookmark(timestamp);
 check(typeof bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(bookmark),'Recovery bookmark unavailable; stop without applying.');
 log('Verified exact isolated staging identity, 32-migration history, existing record counts, marker and recovery point at '+timestamp+'.');
 if(mode==='plan'){log('Read-only preflight passed: only migration 033 and 034 pending.');return;}
 check(same(await verify(client,false),baseline),'Staging record counts changed after preflight; stop and arrange a quiet window.');
 await client.apply();
 check(same(await verify(client,true),baseline),'Postmigration existing record counts changed; stop and review recovery. No automatic restore.');
 log('PASS: isolated staging 033 and 034 applied once; ordered history, prior record counts, marker, empty new ledgers, triggers and foreign keys verified.');
}
async function main(){
 const {STAGING_ACTION:mode,STAGING_CONFIRMATION:confirmation,STAGING_D1_ID:dbId,CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token,WRANGLER_BIN:wrangler}=process.env;
 check(typeof accountId==='string'&&/^[0-9a-f]{32}$/i.test(accountId),'Protected account ID is required.');
 check(typeof token==='string'&&token.length>0,'Protected short-lived D1 token is required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Protected verified staging UUID is required.');
 check(typeof wrangler==='string'&&isAbsolute(wrangler),'Pinned Wrangler executable is required.');
 const source=fileURLToPath(new URL('../database/',import.meta.url)),files=readdirSync(source).filter(n=>/^\d{3}_.+\.sql$/.test(n)).sort();
 const dir=mkdtempSync(join(tmpdir(),'bc-staging-upgrade-034-')),config=join(dir,'wrangler.json');
 try{
  mkdirSync(join(dir,'database'));
  for(const file of files)copyFileSync(join(source,file),join(dir,'database',file));
  writeFileSync(config,JSON.stringify({name:'businesscheck-staging-upgrade-034',account_id:accountId,compatibility_date:'2025-11-01',
   d1_databases:[{binding:'STAGING_DB',database_name:STAGING_NAME,database_id:dbId,migrations_dir:'database'}]}),{mode:0o600});
  function cli(args){
   try{return execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,
    env:{...process.env,CLOUDFLARE_SEND_METRICS:'false',CI:'true'}});}
   catch{throw Error('Cloudflare D1 command failed. Stop and review privately; do not rerun apply automatically.');}
  }
  const client={
   list:()=>JSON.parse(cli(['list','--json'])),
   query(sql){
    const result=JSON.parse(cli(['execute','STAGING_DB','--remote','--command',sql,'--json']));
    check(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 verification query failed.');
    return result[0].results;
   },
   async bookmark(timestamp){
    // This read-only official API call is bound to the verified account and database IDs.
    const url=new URL('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+dbId+'/time_travel/bookmark');
    url.searchParams.set('timestamp',timestamp);
    try{
     const response=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});
     if(!response.ok)throw Error('Provider error');
     const data=await response.json();
     if(data.success!==true)throw Error('Provider error');
     return data.result?.bookmark;
    }catch{throw Error('Could not verify Cloudflare recovery point. No migration may proceed.');}
   },
   apply(){cli(['migrations','apply','STAGING_DB','--remote']);}
  };
  await upgradeStaging({mode,confirmation,dbId,files,client});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{console.error(error instanceof SyntaxError?'Unexpected provider response; stop and review.':error.message);process.exitCode=1;});
}
