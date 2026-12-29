// Guarded incremental upgrade of populated production D1. No initialization, reset, restore or feature activation.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync,copyFileSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MIGRATIONS as BASE_MIGRATIONS,TABLES as BASE_TABLES} from './production-d1-initialize.mjs';
export const PRODUCTION_NAME='businesscheck-production';
export const CONFIRMATION='UPGRADE businesscheck-production TO 034';
export const MIGRATIONS=Object.freeze([...BASE_MIGRATIONS,'033_live_payment_risk_reserve.sql','034_live_refund_execution.sql']);
export const EXISTING_TABLES=Object.freeze([...BASE_TABLES].sort());
const BLOB_HASHES=Object.freeze(["eb7b51217b4980c2ac37eebb9713b4c16514199d","5cafd57c9e7537ad6040bbfffccc2236172c9848","732293acdd88c6c7b22d0655b5c577a1bd628962","bff31ebcf063b0abe37749d3a1054f03a1e1a227","b92da1442ddba8276889437764db11eea2091dc8","a9fa3aa814a8da72a612e74367900ca70930db1a","f7d2aecf9338b4332e058cbc1ed38ee6beed96d8","fdd499fe12bd32d6656e9732c99905a6266d1e24","11eebf15cd7a9ecfb8663ecfb5876ccb8989e8ab","62bec15b864cd416f916cfb1dbb747a9212de77a","bec8575a1af478fb876e59f088532240170cacd2","66859bf3574a2f265fe1d4495350fa17cf661766","9518b12fc3a773d2990c1c62e038c0bc17845afb","bd35bb7c2d8652384095c4f90eeca3cf548f30c5","ea8b1bd7ffb6772b18cc77731bc9e8e88093dbab","bfa6e1aa984a00eb1e7b640a3286f8835fb57ec0","2d7ff106390a09bed56de71e873b93c71f0dc8b1","0a9e5c16966192e8168e44fd0b56935cab608f34","1f88b886a89fc7f525c4330d0bc3f9165bc05f3f","e3d59b76ed82e3d1d520df3f01982ae0a33a6049","f684de97a9d5c2fa2a53032a161c8fa5c77e783c","760549409027de448ddfc9617f069cbf094d8128","216b70955c810a1207f80e37fe629cce2e88aebf","00e992d662602db52da9b833a1b51b9fbb7532ae","5f0bebb82596188fb29690458844818814981045","40e8264745268b7af3786b113a130798cb6b5695","35ba14e7bcd9a80c9a947f56e73f0e1d0d3ec5c6","3f2280268511bd48516217d74e158fd3795cf6a3","bd285166ca9faa834ab940f73de166b2eac925ac","865d31b397f6d7a56139e0b006cc1f0e7a8be931","1a7ce44af42375c9048e390cdf00f706a7309470","425a6fdff12d84f504cb619fae8fa9b91551ed7b","8296134915813765ab27651a54f8cef55cc3b482","cf386ab82dc55788c13198f367c4f8fd05f0b728"]);
export function validateMigrationDirectory(dir){
 const names=readdirSync(dir).filter(n=>/^\d{3}_.+\.sql$/.test(n)).sort();
 check(same(names,MIGRATIONS),'Unexpected migration inventory.');
 for(const [i,name] of names.entries()){
  const path=join(dir,name);check(lstatSync(path).isFile(),'Migration must be an ordinary file.');
  const body=readFileSync(path);const hash=createHash('sha1').update('blob '+body.length+'\0').update(body).digest('hex');
  check(hash===BLOB_HASHES[i],'Migration contents changed; stop for schema review.');
 }
 return names;
}
const ADDED_INDEXES=['live_risk_object_history','live_risk_payment_history','live_settlement_payment_history'];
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
 check(Array.isArray(markers)&&markers.length===0,'Production must have no sandbox marker.');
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
  const indexes=await client.query("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name IN ('live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts') AND substr(name,1,7)<>'sqlite_' ORDER BY name");
  check(same(indexes?.map(r=>r.name),ADDED_INDEXES),'New migration index check failed.');
 }
 return counts;
}
export async function upgradeProduction({mode,confirmation,quietWindow,dbId,files,client,log=console.log,now=()=>Date.now()}){
 check(mode==='plan'||mode==='apply','Invalid production operation.');
 check(mode!=='apply'||(confirmation===CONFIRMATION&&quietWindow===true),'Explicit production migration 034 confirmation required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Verified production UUID required.');
 check(same(files,MIGRATIONS),'Only exact 34 reviewed migrations supported. Stop for schema review.');
 async function identity(){
  const databases=await client.list();
  check(Array.isArray(databases),'Could not verify database identity.');
  const prod=databases.filter(db=>db?.name===PRODUCTION_NAME),staging=databases.filter(db=>db?.name==='businesscheck-staging');
  check(prod.length===1&&prod[0].uuid===dbId&&staging.length===1&&uuidPattern.test(staging[0].uuid??'')&&staging[0].uuid!==dbId&&databases.filter(db=>db?.uuid===dbId).length===1,'Distinct staging and production identity required.');
 }
 await identity();
 const baseline=await verify(client,false);
 const timestamp=new Date(now()-5000).toISOString();
 const bookmark=await client.bookmark(timestamp);
 check(typeof bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(bookmark),'Recovery bookmark unavailable; stop without applying.');
 log('Verified exact production identity, 32-migration history, existing record counts, absent sandbox marker and recovery point at '+timestamp+'.');
 if(mode==='plan'){log('Read-only preflight passed: only migration 033 and 034 pending.');return;}
 await identity();
 check(same(await verify(client,false),baseline),'Production record counts changed after preflight; stop and arrange a quiet window.');
 await client.apply();
 await identity();
 check(same(await verify(client,true),baseline),'Postmigration existing record counts changed; stop and review recovery. No automatic restore.');
 log('PASS: production 033 and 034 applied once; ordered history, prior record counts, absent sandbox marker, empty new ledgers, indexes, triggers and foreign keys verified.');
}
async function main(){
 const {PRODUCTION_ACTION:mode,PRODUCTION_CONFIRMATION:confirmation,PRODUCTION_QUIET_WINDOW:quietWindow,PRODUCTION_D1_ID:dbId,PRODUCTION_CF_ACCOUNT_ID:accountId,PRODUCTION_CF_D1_TOKEN:token,WRANGLER_BIN:wrangler}=process.env;
 check(mode==='plan'||(mode==='apply'&&confirmation===CONFIRMATION&&quietWindow==='true'),'Invalid operation or missing exact approval.');
 check(typeof accountId==='string'&&/^[0-9a-f]{32}$/i.test(accountId),'Protected account ID is required.');
 check(typeof token==='string'&&token.length>=20,'Protected short-lived D1 token is required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Protected verified production UUID is required.');
 check(typeof wrangler==='string'&&isAbsolute(wrangler),'Pinned Wrangler executable is required.');
 const source=fileURLToPath(new URL('../database/',import.meta.url)),files=validateMigrationDirectory(source);
 const dir=mkdtempSync(join(tmpdir(),'bc-production-upgrade-034-')),config=join(dir,'wrangler.json');
 try{
  chmodSync(dir,0o700);mkdirSync(join(dir,'database'),{mode:0o700});
  for(const file of files){const target=join(dir,'database',file);copyFileSync(join(source,file),target);chmodSync(target,0o600);}
  validateMigrationDirectory(join(dir,'database'));
  writeFileSync(config,JSON.stringify({name:'businesscheck-production-upgrade-034',account_id:accountId,compatibility_date:'2025-11-01',
   d1_databases:[{binding:'PRODUCTION_DB',database_name:PRODUCTION_NAME,database_id:dbId,migrations_dir:'database'}]}),{mode:0o600});
  function cli(args){
   try{return execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,
    env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,TMPDIR:dir,CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_SEND_METRICS:'false',CI:'true'}});}
   catch{throw Error('Cloudflare D1 command failed. Stop and review privately; do not rerun apply automatically.');}
  }
  const client={
   list:()=>JSON.parse(cli(['list','--json'])),
   query(sql){
    const result=JSON.parse(cli(['execute','PRODUCTION_DB','--remote','--command',sql,'--json']));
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
   apply(){cli(['migrations','apply','PRODUCTION_DB','--remote']);}
  };
  await upgradeProduction({mode,confirmation,quietWindow:quietWindow==='true',dbId,files,client});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{console.error(error instanceof SyntaxError?'Unexpected provider response; stop and review.':error.message);process.exitCode=1;});
}
