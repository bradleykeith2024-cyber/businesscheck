// Exercise the incremental guard with real local D1 before using it remotely.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {upgradeStaging,CONFIRMATION,MIGRATIONS,STAGING_NAME} from '../scripts/staging-upgrade-032.mjs';
const source=fileURLToPath(new URL('../database/',import.meta.url));
const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install));
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-local-upgrade-032-'));
const config=join(dir,'wrangler.json'),state=join(dir,'state');
const fakeId='00000000-0000-4000-8000-000000000032';
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
let platform,applied=0;
async function close(){if(platform){await platform.dispose();platform=undefined;}}
async function connect(){platform=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});}
function migrate(){
 execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});
}
try{
 mkdirSync(join(dir,'database'));
 for(const f of MIGRATIONS.slice(0,31))copyFileSync(join(source,f),join(dir,'database',f));
 writeFileSync(config,JSON.stringify({name:'bc-disposable-incremental-test',compatibility_date:'2025-11-01',d1_databases:[{binding:'DB',database_name:'fictional-upgrade-only',database_id:fakeId,migrations_dir:'database'}]}));
 migrate();await connect();
 // The provider list and Time Travel bookmark are synthetic. The database SQL and
 // incremental migration are real workerd D1 operations, with strictly local bindings.
 const client={
  list:()=>[{name:STAGING_NAME,uuid:fakeId}],
  async query(sql){const r=await platform.env.DB.prepare(sql).all();assert.ok(r.success);return r.results;},
  bookmark:()=> '00000001-00000002-00004e2f-00000000000000000000000000000000',
  async apply(){applied++;await close();const next=MIGRATIONS[31];copyFileSync(join(source,next),join(dir,'database',next));migrate();await connect();}
 };
 const options={mode:'plan',dbId:fakeId,files:[...MIGRATIONS],client,log(){}};
 await upgradeStaging(options);assert.equal(applied,0);
 await upgradeStaging({...options,mode:'apply',confirmation:CONFIRMATION});assert.equal(applied,1);
 await assert.rejects(upgradeStaging({...options,mode:'apply',confirmation:CONFIRMATION}),/Unexpected migration history/);
 assert.equal(applied,1);
 console.log('PASS: real local D1 incremental 031 to 032, exact schema, migration history, empty application tables, indexes, foreign keys and repeated-apply denial. Provider bookmark was synthetic.');
}finally{await close();rmSync(dir,{recursive:true,force:true});}
