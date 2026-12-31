// Real local Wrangler/D1 rehearsal. No Cloudflare credentials or remote access.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {MIGRATIONS} from '../scripts/production-upgrade-034.mjs';
import {buildKyMigration,upgradeKyProduction,KY_MIGRATION,CONFIRMATION} from '../scripts/production-ky-035.mjs';
const installation=process.env.D1_TOOL_ROOT;
assert.ok(installation&&isAbsolute(installation),'Pinned local Wrangler required');
const wrangler=join(installation,'node_modules','.bin','wrangler');
const {getPlatformProxy}=createRequire(join(installation,'node_modules','wrangler','package.json'))('wrangler');
const source=fileURLToPath(new URL('../database/',import.meta.url)),proposalDir=fileURLToPath(new URL('../server-preparation/',import.meta.url));
const pkg=buildKyMigration(source,proposalDir),dir=mkdtempSync(join(tmpdir(),'bc-ky-035-local-')),state=join(dir,'state'),config=join(dir,'wrangler.json');
const id='00000000-0000-4000-8000-000000000035',stage='00000000-0000-4000-8000-000000000034';
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
let proxy;
async function close(){if(proxy){await proxy.dispose();proxy=null;}}
async function db(){if(!proxy)proxy=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});return proxy.env.DB;}
function apply(){return execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});}
try{
 mkdirSync(join(dir,'migrations'));
 for(const name of MIGRATIONS)copyFileSync(join(source,name),join(dir,'migrations',name));
 writeFileSync(config,JSON.stringify({name:'businesscheck-fictional-ky-035',compatibility_date:'2025-11-01',d1_databases:[{binding:'DB',database_name:'fictional-only',database_id:id,migrations_dir:'migrations'}]}));
 apply();
 const d=await db();
 for(const sql of ["INSERT INTO accounts(id,email) VALUES('owner','fictional@example.test')","INSERT INTO workspaces(id,name) VALUES('w','Fictional')","INSERT INTO memberships VALUES('w','owner','owner')"])assert.equal((await d.prepare(sql).run()).success,true);
 const before=(await d.prepare('SELECT * FROM accounts').all()).results;
 writeFileSync(join(dir,'migrations',KY_MIGRATION),pkg.sql);
 let writes=0;
 const client={list:()=>[{name:'businesscheck-production',uuid:id},{name:'businesscheck-staging',uuid:stage}],
  async query(sql){const r=await (await db()).prepare(sql).all();assert.equal(r.success,true);return r.results;},
  bookmark:()=> '00000001-00000002-00000003-00000000000000000000000000000000',
  async apply(){assert.equal(++writes,1);await close();apply();}};
 const args={dbId:id,pkg,client,quietWindow:true,confirmation:CONFIRMATION};
 assert.deepEqual(await upgradeKyProduction({...args,mode:'plan'}),{applied:false});assert.equal(writes,0);
 assert.deepEqual(await upgradeKyProduction({...args,mode:'apply'}),{applied:true});assert.equal(writes,1);
 assert.deepEqual((await (await db()).prepare('SELECT * FROM accounts').all()).results,before);
 assert.deepEqual((await (await db()).prepare('PRAGMA foreign_key_check').all()).results,[]);
 await assert.rejects(upgradeKyProduction({...args,mode:'apply'}),/Unexpected migration history/);
 console.log('PASS: actual disposable local D1 034→035 single migration, exact schema and existing records preserved, no remote calls.');
}finally{await close();rmSync(dir,{recursive:true,force:true});}
