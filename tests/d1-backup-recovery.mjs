// Local-only backup recovery rehearsal. Uses fake IDs, fictional records and no remote credentials.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as documents} from '../functions/api/documents.js';

const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install),'Provide the pinned local Wrangler installation');
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-d1-recovery-'));
const schema=fileURLToPath(new URL('../database/',import.meta.url));
const files=readdirSync(schema).filter(name=>/^\d{3}_.*\.sql$/.test(name)).sort();
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(CF_|CLOUDFLARE_)/i.test(k)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
const backup=join(dir,'fictional-backup.sql');
const configs=['source','restore'].map((name,i)=>{
 const root=join(dir,name),config=join(root,'wrangler.json'),state=join(root,'.wrangler','state');
 mkdirSync(join(root,'database'),{recursive:true});
 for(const f of files)copyFileSync(join(schema,f),join(root,'database',f));
 writeFileSync(config,JSON.stringify({name:'bc-disposable-'+name,compatibility_date:'2025-11-01',
  d1_databases:[{binding:'DB',database_name:'fictional-'+name,database_id:'00000000-0000-4000-8000-00000000000'+(3+i),migrations_dir:'database'}]}));
 return {root,config,state};
});
let platform;
function cli(target,args){
 assert.ok(!args.includes('--remote'),'Never operate on a remote database');
 try{return execFileSync(wrangler,['d1',...args,'--local','--config',target.config],
  {cwd:target.root,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000});}
 catch(error){if(error.stdout)console.error(error.stdout);throw error;}
}
async function connect(target){
 platform=await getPlatformProxy({configPath:target.config,persist:{path:join(target.state,'v3')},remoteBindings:false});
 return platform.env.DB;
}
async function close(){if(platform){await platform.dispose();platform=undefined;}}
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
async function snapshot(db){
 const objects=await rows(db,"SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name");
 const data={};
 for(const {name,type} of objects){
  if(type!=='table')continue;
  assert.match(name,/^[a-z_][a-z0-9_]*$/i);
  data[name]=(await rows(db,'SELECT * FROM "'+name+'"')).map(row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort()))).sort();
 }
 return {objects,data};
}
const now=Math.floor(Date.now()/1000);
const origin='https://fictional-restore.example.test';
const token='a'.repeat(64),token2='b'.repeat(64);
const cookie=t=>'__Host-bc_session='+t;
const request=(db,path,t)=>({request:new Request(origin+path,{headers:{Cookie:cookie(t)}}),env:{DB:db,CUSTOMER_AUTH_ENABLED:'true'}});
try{
 const [src,restored]=configs;
 cli(src,['migrations','apply','DB','--persist-to',src.state]);
 let DB=await connect(src);
 const seed=[
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['a','alice@example.test']],
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['b','bob@example.test']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wa','Fictional A']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wb','Fictional B']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wa','a']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wb','b']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','a','a']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','b','b']],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wa','customers','[{"name":"Fictional client A"}]',3]],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wb','customers','[{"name":"Fictional client B"}]',2]],
  ['INSERT INTO scheduled_jobs(id,workspace_id,title,scheduled_date,assigned_account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',['job','wa','Fictional service','2030-01-01','a',now,now]],
  ['INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',['fictional-payment','wa','subscription','usd',1000,'succeeded','2030-01-01','2030-01-01']],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[await sessionHash(token),'a',now+3600,now]],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[await sessionHash(token2),'b',now+3600,now]],
  ['INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES (?,?,?,?,?)',['c'.repeat(64),'d'.repeat(64),'e'.repeat(64),'f'.repeat(64),now+600]]
 ];
 await DB.batch(seed.map(([sql,args])=>DB.prepare(sql).bind(...args)));
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 assert.equal((await session(request(DB,'/api/session',token))).status,200);
 const expected=await snapshot(DB);
 assert.equal(expected.data.d1_migrations.length,files.length);
 await close();
 // Export full schema and data to a disposable file; the source uses the default local persistence directory.
 assert.ok(existsSync(join(src.state,'v3','d1')));
 cli(src,['export','DB','--output',backup]);
 assert.ok(existsSync(backup),'Expected a logical D1 backup');
 // Restore into a fresh binding/UUID and separate filesystem. Never import into a populated DB.
 cli(restored,['execute','DB','--file',backup,'--persist-to',restored.state,'--yes']);
 DB=await connect(restored);
 assert.deepEqual(await snapshot(DB),expected,'Backup must reproduce every application table, row, index and trigger');
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 assert.deepEqual((await rows(DB,'SELECT name FROM d1_migrations ORDER BY id')).map(r=>r.name),files);
 // Check actual server authorization against restored data before session sanitization.
 const docPath='/api/documents?workspace=wa&key=customers';
 const owned=await documents(request(DB,docPath,token));
 assert.equal(owned.status,200);
 const doc=await owned.json();
 assert.equal(doc.revision,3);
 assert.deepEqual(doc.payload,[{name:'Fictional client A'}]);
 assert.equal((await documents(request(DB,docPath,token2))).status,404);
 // Recovery must invalidate ALL pre-restore login transactions and sessions before reopening.
 await DB.batch([DB.prepare('UPDATE account_sessions SET revoked_at=? WHERE revoked_at IS NULL').bind(now),
  DB.prepare('DELETE FROM oidc_login_state')]);
 for(const t of [token,token2])assert.equal((await session(request(DB,'/api/session',t))).status,401);
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM oidc_login_state'))[0].n,0);
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 // No migration should be re-applied after a full restore.
 await close();
 cli(restored,['migrations','apply','DB','--persist-to',restored.state]);
 DB=await connect(restored);
 assert.deepEqual((await rows(DB,'SELECT name FROM d1_migrations ORDER BY id')).map(r=>r.name),files);
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM workspace_documents'))[0].n,2);
 console.log('PASS: full logical backup, separate local D1 restore, schema/data/migration comparison, workspace isolation, preservation of records, session invalidation and repeat migration.');
}finally{
 await close();
 rmSync(dir,{recursive:true,force:true});
}
