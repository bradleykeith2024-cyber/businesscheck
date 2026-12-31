// Explicitly guarded Kentucky-only schema upgrade. No application flag,
// payment, refund, credential issuance, restoration or customer data export.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,copyFileSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MIGRATIONS,validateMigrationDirectory,PRODUCTION_NAME} from './production-upgrade-034.mjs';
export const KY_MIGRATION='035_kentucky_commercial.sql';
export const CONFIRMATION='UPGRADE businesscheck-production TO KY 035';
export const PROPOSALS=Object.freeze([
 ['stripe-tax-ledger-proposal.sql','25be72214e8386e8b7d355ad8f3f928a7162fd5d'],
 ['stripe-live-ky-admission-proposal.sql','d112593bace624ac464aaaeff36572d9d682f8e0'],
 ['stripe-live-ky-renewal-release-proposal.sql','85e5dab53a5a100ffd704e95b28bef2b25644e7d'],
 ['stripe-live-tax-refund-completion-proposal.sql','2d596482cd7f1c9d80ed5b0946f075e566575a71'],
 ['stripe-live-ky-refund-release-proposal.sql','5795644545a6c58665baba84fad1505a1e2e768f']
].map(Object.freeze));
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const SCHEMA_QUERY="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name<>'d1_migrations' AND tbl_name<>'d1_migrations' ORDER BY type,name";
const schema=rows=>{
 check(Array.isArray(rows)&&rows.every(r=>typeof r.type==='string'&&typeof r.name==='string'&&typeof r.tbl_name==='string'&&(r.sql===null||typeof r.sql==='string')),'Invalid schema response.');
 return rows.map(r=>[r.type,r.name,r.tbl_name,r.sql?.trim().replace(/\s+/g,' ')??null]);
};
const tables=rows=>rows.filter(r=>r[0]==='table').map(r=>r[1]).sort();
const blob=body=>createHash('sha1').update('blob '+body.length+'\0').update(body).digest('hex');
export function buildKyMigration(databaseDir,proposalDir){
 const files=validateMigrationDirectory(databaseDir);
 const sql=PROPOSALS.map(([name,hash])=>{
  const path=join(proposalDir,name);check(lstatSync(path).isFile(),'Proposal must be a regular file.');const body=readFileSync(path);
  check(blob(body)===hash,'Proposal changed; stop for schema review.');return body.toString('utf8');
 }).join('\n');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('PRAGMA foreign_keys=ON');
  for(const file of files)db.exec(readFileSync(join(databaseDir,file),'utf8'));
  const before=schema(db.prepare(SCHEMA_QUERY).all());
  db.exec('BEGIN');try{db.exec(sql);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  const after=schema(db.prepare(SCHEMA_QUERY).all()),beforeTables=tables(before),afterTables=tables(after);
  check(beforeTables.length===51&&afterTables.length===60&&beforeTables.every(n=>afterTables.includes(n)),'Unexpected migration table inventory.');
  const afterKeys=new Set(after.map(x=>x[0]+':'+x[1]));
  check(before.every(x=>afterKeys.has(x[0]+':'+x[1])),'Previously installed schema object disappeared.');
  check(db.prepare('PRAGMA foreign_key_check').all().length===0,'Local foreign key check failed.');
  return {sql,before,after,beforeTables,afterTables};
 }finally{db.close();}
}
const EMPTY_BEFORE=['payment_sandbox_environment','checkout_attempts','payment_ledger','billing_events','initial_subscription_activations','subscription_renewals','satisfaction_refund_completions','live_refund_execution_attempts','live_payment_risk_observations','live_payment_settlement_observations'];
function countSql(names){
 check(names.every(n=>/^[a-z_][a-z0-9_]*$/.test(n)),'Unsafe table name.');
 return "SELECT "+names.map(n=>"(SELECT COUNT(*) FROM "+n+") AS "+n).join(",");
}
async function verify(client,pkg,upgraded){
 const history=await client.query('SELECT name FROM d1_migrations ORDER BY id');
 check(eq(history?.map(r=>r.name),[...MIGRATIONS,...(upgraded?[KY_MIGRATION]:[])]),'Unexpected migration history.');
 check(eq(schema(await client.query(SCHEMA_QUERY)),upgraded?pkg.after:pkg.before),'Unexpected or changed schema definition.');
 const expected=upgraded?pkg.afterTables:pkg.beforeTables;
 // D1 limits compound SELECT terms below desktop SQLite's limit. Keep each
 // count query bounded and validate the complete ordered inventory.
 const raw=[];
 for(let i=0;i<expected.length;i+=10){
  const names=expected.slice(i,i+10),part=await client.query(countSql(names));
  check(Array.isArray(part)&&part.length===1&&eq(Object.keys(part[0]).sort(),names),'Record-count query failed.');
  raw.push(...names.map(name=>({name,total:part[0][name]})));
 }
 check(Array.isArray(raw)&&eq(raw.map(r=>r.name),expected)&&raw.every(r=>Number.isSafeInteger(r.total)&&r.total>=0),'Record-count verification failed.');
 const counts=Object.fromEntries(raw.map(r=>[r.name,r.total]));
 check(EMPTY_BEFORE.every(n=>counts[n]===0),'Production has existing payment or sandbox activity; review required.');
 if(upgraded)check(pkg.afterTables.filter(n=>!pkg.beforeTables.includes(n)).every(n=>counts[n]===0),'New billing tables are populated; stop.');
 const active=await client.query('SELECT (SELECT count(*) FROM account_sessions WHERE revoked_at IS NULL AND expires_at>unixepoch()) AS sessions,(SELECT count(*) FROM oidc_login_state WHERE expires_at>unixepoch()) AS logins');
 check(active?.length===1&&active[0].sessions===0&&active[0].logins===0,'Active sessions or authentication operations; arrange quiet window.');
 check((await client.query('PRAGMA foreign_key_check'))?.length===0,'Foreign key integrity verification failed.');
 return pkg.beforeTables.map(n=>counts[n]);
}
export async function upgradeKyProduction({mode,confirmation,quietWindow,dbId,pkg,client,log=console.log,now=()=>Date.now()}){
 check(mode==='plan'||mode==='apply','Invalid operation.');
 check(mode==='plan'||(confirmation===CONFIRMATION&&quietWindow===true),'Exact production approval and quiet window required.');
 check(uuid.test(dbId??''),'Verified production UUID required.');
 async function identity(){
  const all=await client.list();check(Array.isArray(all),'D1 inventory unavailable.');
  const prod=all.filter(x=>x?.name===PRODUCTION_NAME),stage=all.filter(x=>x?.name==='businesscheck-staging');
  check(prod.length===1&&prod[0].uuid===dbId&&stage.length===1&&uuid.test(stage[0].uuid??'')&&stage[0].uuid!==dbId&&all.filter(x=>x?.uuid===dbId).length===1,'Distinct production/staging identity required.');
 }
 await identity();const baseline=await verify(client,pkg,false);
 const stamp=new Date(now()-5000).toISOString(),bookmark=await client.bookmark(stamp);
 check(typeof bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(bookmark),'Recovery point unavailable.');
 log('PASS: verified 034 baseline, zero payments/active sessions, exact expected schema and recent recovery point.');
 if(mode==='plan')return {applied:false};
 await identity();check(eq(await verify(client,pkg,false),baseline),'Record counts changed; stop and review.');
 await client.apply();
 await identity();check(eq(await verify(client,pkg,true),baseline),'Post-upgrade counts changed; stop and review. Never auto-restore.');
 log('PASS: only migration 035 applied; 60 application tables, new ledgers empty, old record counts and integrity verified.');
 return {applied:true};
}
async function main(){
 const {KY_D1_ACTION:mode,KY_D1_CONFIRMATION:confirmation,KY_D1_QUIET_WINDOW:quiet,KY_D1_DATABASE_ID:dbId,KY_D1_CF_ACCOUNT_ID:accountId,KY_D1_CF_TOKEN:token,WRANGLER_BIN:wrangler}=process.env;
 check(mode==='plan'||(mode==='apply'&&confirmation===CONFIRMATION&&quiet==='true'),'Missing approval.');
 check(uuid.test(dbId??'')&&/^[0-9a-f]{32}$/i.test(accountId??'')&&typeof token==='string'&&token.length>=20&&isAbsolute(wrangler??''),'Protected database identity and short-lived token required.');
 const dbDir=fileURLToPath(new URL('../database/',import.meta.url)),proposalDir=fileURLToPath(new URL('../server-preparation/',import.meta.url));
 const pkg=buildKyMigration(dbDir,proposalDir),dir=mkdtempSync(join(tmpdir(),'bc-ky-035-')),config=join(dir,'wrangler.json');
 try{
  chmodSync(dir,0o700);mkdirSync(join(dir,'database'),{mode:0o700});
  for(const name of MIGRATIONS){const file=join(dir,'database',name);copyFileSync(join(dbDir,name),file);chmodSync(file,0o600);}
  writeFileSync(join(dir,'database',KY_MIGRATION),pkg.sql,{mode:0o600});
  writeFileSync(config,JSON.stringify({name:'businesscheck-ky-035',account_id:accountId,compatibility_date:'2025-11-01',d1_databases:[{binding:'PRODUCTION_DB',database_name:PRODUCTION_NAME,database_id:dbId,migrations_dir:'database'}]}),{mode:0o600});
  function cli(args){
   try{return execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,TMPDIR:dir,CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_SEND_METRICS:'false',CI:'true'}});}
   catch{throw Error('Cloudflare command unconfirmed. Stop; never automatically retry any apply.');}
  }
  const client={list:()=>JSON.parse(cli(['list','--json'])),query(sql){const r=JSON.parse(cli(['execute','PRODUCTION_DB','--remote','--command',sql,'--json']));check(Array.isArray(r)&&r.length===1&&r[0].success===true&&Array.isArray(r[0].results),'D1 query failed.');return r[0].results;},
   async bookmark(timestamp){const url=new URL('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+dbId+'/time_travel/bookmark');url.searchParams.set('timestamp',timestamp);
    try{const r=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});const d=await r.json();check(r.ok&&d.success===true,'Recovery check failed.');return d.result?.bookmark;}catch{throw Error('Recovery point unavailable.');}},
   apply(){cli(['migrations','apply','PRODUCTION_DB','--remote']);}};
  await upgradeKyProduction({mode,confirmation,quietWindow:quiet==='true',dbId,pkg,client});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Kentucky production upgrade failed or unverified; stop and inspect privately. No automatic retry.');process.exitCode=1;});
