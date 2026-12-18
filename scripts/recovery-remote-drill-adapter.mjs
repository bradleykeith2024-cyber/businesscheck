// Dedicated fictional-only D1 adapter. There is intentionally no scheduled or push-triggered
// write workflow. Run only after owner approval, a fresh binding review, and short-lived access.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync,copyFileSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {preflight,SOURCE,TARGET} from './recovery-remote-preflight.mjs';
import {runRecoveryDrill} from './recovery-remote-drill-core.mjs';
import {fictionalSeedSql} from './recovery-remote-fixture.mjs';

const requireOk=(ok,message)=>{if(!ok)throw Error(message);};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emptySql="SELECT type,name FROM sqlite_schema WHERE name NOT IN ('_cf_KV','sqlite_sequence') ORDER BY type,name";
const schemaSql="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE substr(name,1,7) <> 'sqlite_' AND substr(name,1,4) <> '_cf_' ORDER BY type,name";
const fkSql='PRAGMA foreign_key_check';
const backupLimit=8*1024*1024;

export function createRecoveryAdapter({sourceId,targetId,accountId,writeToken,wrangler,migrationDir,confirmedIsolatedWrite=false,exec=execFileSync}){
 requireOk(confirmedIsolatedWrite===true,'Separate owner approval and current deployment binding review required.');
 requireOk(uuid.test(sourceId||'')&&uuid.test(targetId||'')&&sourceId.toLowerCase()!==targetId.toLowerCase(),'Two distinct dedicated recovery UUIDs required.');
 requireOk(/^[0-9a-f]{32}$/i.test(accountId||'')&&typeof writeToken==='string'&&writeToken.length>=20,'Protected account and short-lived D1 write credential required.');
 requireOk(typeof wrangler==='string'&&isAbsolute(wrangler)&&typeof migrationDir==='string'&&isAbsolute(migrationDir),'Pinned Wrangler and reviewed migration directory required.');
 const migrations=readdirSync(migrationDir).filter(name=>/^\d{3}_.*\.sql$/.test(name)).sort();
 requireOk(migrations.length>0&&migrations.every(name=>/^\d{3}_[a-z0-9_]+\.sql$/i.test(name)&&lstatSync(join(migrationDir,name)).isFile()),'Reviewed migration files required.');
 const dir=mkdtempSync(join(tmpdir(),'bc-fictional-remote-drill-'));
 const config=join(dir,'wrangler.json'),backup=join(dir,'fixture-backup.sql'),now=Math.floor(Date.now()/1000);
 let phase='fresh',backupHash;
 const roles={[SOURCE]:{id:sourceId,binding:'RECOVERY_SOURCE'},[TARGET]:{id:targetId,binding:'RECOVERY_TARGET'}};
 try{
  chmodSync(dir,0o700);mkdirSync(join(dir,'database'),{mode:0o700});
  for(const name of migrations){const dest=join(dir,'database',name);copyFileSync(join(migrationDir,name),dest);chmodSync(dest,0o600);}
  writeFileSync(config,JSON.stringify({name:'bc-fictional-remote-drill',account_id:accountId,compatibility_date:'2025-11-01',d1_databases:Object.entries(roles).map(([database_name,{id,binding}])=>({database_name,binding,database_id:id,migrations_dir:'database'}))}),{mode:0o600});
 }catch{rmSync(dir,{recursive:true,force:true});throw Error('Could not prepare isolated recovery directory.');}
 const env={PATH:process.env.PATH||'/usr/bin:/bin',HOME:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,TMPDIR:dir,CI:'true',CLOUDFLARE_SEND_METRICS:'false',CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:writeToken};
 function binding(name,id){requireOk((name===SOURCE||name===TARGET)&&roles[name].id===id,'Unexpected database role or ID; stop.');return roles[name].binding;}
 function cli(args,json=false){
  requireOk(phase!=='closed'&&phase!=='failed','Recovery adapter is closed or failed; do not retry.');
  try{
   const out=exec(wrangler,['d1',...args,'--config',config],{cwd:dir,env,stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout:180000,maxBuffer:backupLimit});
   return json?JSON.parse(out):undefined;
  }catch{throw Error('D1 operation failed. No automatic retries; inspect authorized fixture databases privately.');}
 }
 function list(){return cli(['list','--json'],true);}
 function query(name,id,sql){
  requireOk([emptySql,schemaSql,fkSql].includes(sql)||/^SELECT \* FROM "[a-z_][a-z0-9_]*"$/i.test(sql),'Unexpected read query; stop.');
  const r=cli(['execute',binding(name,id),'--remote','--command',sql,'--json'],true);
  requireOk(Array.isArray(r)&&r.length===1&&r[0].success===true&&Array.isArray(r[0].results),'D1 read query failed; stop.');return r[0].results;
 }
 function identity(){const dbs=list();requireOk(Array.isArray(dbs),'Database inventory unavailable.');for(const [name,{id}] of Object.entries(roles)){const matches=dbs.filter(db=>db?.name===name);requireOk(matches.length===1&&matches[0].uuid===id&&dbs.filter(db=>db?.uuid===id).length===1,'Dedicated database identity changed; stop.');}}
 function blank(name,id){requireOk(query(name,id,emptySql).length===0&&query(name,id,fkSql).length===0,'Destination must still be empty and pass integrity check.');}
 function fixtureAccounts(name,id){const accounts=query(name,id,'SELECT * FROM "accounts"');requireOk(JSON.stringify(accounts.map(a=>a.email).sort())===JSON.stringify(['alice@example.test','blocked@example.test','bob@example.test']),'Unexpected fixture accounts; stop.');requireOk(query(name,id,fkSql).length===0,'Foreign-key check failed.');}
 function executeFixed(name,id,sql){const r=cli(['execute',binding(name,id),'--remote','--command',sql,'--yes','--json'],true);requireOk(Array.isArray(r)&&r.length>0&&r.every(x=>x.success===true),'D1 fixed statement execution failed.');}
 function checkBackup(){const f=lstatSync(backup);requireOk(f.isFile()&&f.size>0&&f.size<=backupLimit,'Missing or oversized fictional backup.');return createHash('sha256').update(readFileSync(backup)).digest('hex');}
 async function transition(from,to,name,id,role,action){
  requireOk(phase===from,'Unexpected drill stage; do not rerun.');requireOk(name===role,'Unexpected mutation destination; stop.');binding(name,id);
  try{identity();await action();phase=to;}catch(error){phase='failed';throw error;}
 }
 const client={list,query,
  migrateSource(name,id){return transition('fresh','migrated',name,id,SOURCE,async()=>{
   await preflight({sourceId,targetId,client});cli(['migrations','apply',binding(name,id),'--remote','--force']);
  });},
  seedSource(name,id){return transition('migrated','seeded',name,id,SOURCE,()=>{
   blank(TARGET,targetId);const history=query(name,id,'SELECT * FROM "d1_migrations"').sort((a,b)=>a.id-b.id).map(x=>x.name);
   requireOk(JSON.stringify(history)===JSON.stringify(migrations),'Migration history mismatch; refusing seed.');
   // Refuse any pre-existing accounts, sessions or identity state before inserting fixed records.
   for(const table of ['accounts','account_sessions','oidc_login_state'])requireOk(query(name,id,`SELECT * FROM "${table}"`).length===0,'Unexpected pre-existing records; refusing seed.');
   executeFixed(name,id,fictionalSeedSql(now));fixtureAccounts(name,id);
  });},
  exportSource(name,id){return transition('seeded','exported',name,id,SOURCE,()=>{
   fixtureAccounts(name,id);blank(TARGET,targetId);cli(['export',binding(name,id),'--remote','--output',backup,'--skip-confirmation']);
   backupHash=checkBackup();chmodSync(backup,0o600);
  });},
  importTarget(name,id){return transition('exported','imported',name,id,TARGET,()=>{
   blank(name,id);requireOk(checkBackup()===backupHash,'Fictional backup changed; refusing import.');
   cli(['execute',binding(name,id),'--remote','--file',backup,'--yes']);fixtureAccounts(name,id);
  });},
  sanitizeTarget(name,id){return transition('imported','sanitized',name,id,TARGET,()=>{
   fixtureAccounts(name,id);executeFixed(name,id,`UPDATE account_sessions SET revoked_at=${now} WHERE revoked_at IS NULL;\nDELETE FROM oidc_login_state;`);
  });}
 };
 function close(){phase='closed';rmSync(dir,{recursive:true,force:true});}
 return {client,migrations,close};
}

async function main(){
 // A manual entrypoint, not a workflow: do NOT create or set a write token automatically.
 requireOk(process.argv.length===3&&process.argv[2]==='--execute-fictional-drill'&&process.env.RECOVERY_WRITE_APPROVED==='BUSINESSCHECK_FIXTURE_DRILL_ONLY'&&process.env.RECOVERY_BINDINGS_VERIFIED==='SOURCE_AND_TARGET_UNBOUND','Explicit owner-reviewed isolated write invocation required.');
 const {RECOVERY_SOURCE_ID:sourceId,RECOVERY_TARGET_ID:targetId,RECOVERY_CF_ACCOUNT_ID:accountId,RECOVERY_CF_WRITE_TOKEN:writeToken,WRANGLER_BIN:wrangler}=process.env;
 const adapter=createRecoveryAdapter({sourceId,targetId,accountId,writeToken,wrangler,migrationDir:fileURLToPath(new URL('../database/',import.meta.url)),confirmedIsolatedWrite:true});
 try{const report=await runRecoveryDrill({client:adapter.client,sourceId,targetId,migrations:adapter.migrations,confirmedIsolatedWrite:true});console.log('PASS: fictional isolated D1 backup/restore and session invalidation.',JSON.stringify(report));}
 finally{adapter.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
