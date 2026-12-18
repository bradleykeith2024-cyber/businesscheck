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
import {onRequestGet as feedback} from '../functions/api/pilot-feedback.js';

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
const token='a'.repeat(64),token2='b'.repeat(64),blockedToken='9'.repeat(64);
const cookie=t=>'__Host-bc_session='+t;
const request=(db,path,t)=>({request:new Request(origin+path,{headers:{Cookie:cookie(t)}}),env:{DB:db,CUSTOMER_AUTH_ENABLED:'true'}});
try{
 const [src,restored]=configs;
 cli(src,['migrations','apply','DB','--persist-to',src.state]);
 let DB=await connect(src);
 const seed=[
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['a','alice@example.test']],
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['b','bob@example.test']],
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['blocked','blocked@example.test']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wa','Fictional A']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wb','Fictional B']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wa','a']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wb','b']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','a','a']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','b','b']],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wa','customers','[{"name":"Fictional client A"}]',3]],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wb','customers','[{"name":"Fictional client B"}]',2]],
  ['INSERT INTO scheduled_jobs(id,workspace_id,title,scheduled_date,assigned_account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',['job','wa','Fictional service','2030-01-01','a',now,now]],
  ['INSERT INTO pilot_feedback(workspace_id,profile_completed,customer_test_completed,quote_test_completed,job_test_completed,ease,return_intent,payment_interest,blocker,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['wa',1,1,1,0,4,'yes','maybe','jobs',now]],
  ['INSERT INTO pilot_feedback(workspace_id,profile_completed,customer_test_completed,quote_test_completed,job_test_completed,ease,return_intent,payment_interest,blocker,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['wb',1,0,0,0,2,'maybe','not_answered','navigation',now]],
  ['INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at,cancelled_at) VALUES (?,?,?,?,?)',['fictional-cancelled','wa','a',now-20,now-10]],
  ['INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at) VALUES (?,?,?,?)',['fictional-pending','wa','a',now]],
  ['INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',['fictional-payment','wa','subscription','usd',1000,'succeeded','2030-01-01','2030-01-01']],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[await sessionHash(token),'a',now+3600,now]],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[await sessionHash(token2),'b',now+3600,now]],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[await sessionHash(blockedToken),'blocked',now+3600,now]],
  ['INSERT INTO fraud_reviews(id,account_id,evidence_ref,category,created_at) VALUES (?,?,?,?,?)',['fictional-confirmed','blocked','fictional-evidence-1','account_abuse',now-10]],
  ['INSERT INTO fraud_reviews(id,account_id,evidence_ref,category,created_at) VALUES (?,?,?,?,?)',['fictional-dismissed','b','fictional-evidence-2','account_abuse',now-10]],
  ['INSERT INTO fraud_review_decisions(review_id,actor_id,outcome,decided_at) VALUES (?,?,?,?)',['fictional-confirmed','fictional-platform-admin','confirmed',now]],
  ['INSERT INTO fraud_review_decisions(review_id,actor_id,outcome,decided_at) VALUES (?,?,?,?)',['fictional-dismissed','fictional-platform-admin','dismissed',now]],
  ['INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES (?,?,?,?,?)',['c'.repeat(64),'d'.repeat(64),'e'.repeat(64),'f'.repeat(64),now+600]]
 ];
 await DB.batch(seed.map(([sql,args])=>DB.prepare(sql).bind(...args)));
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 assert.equal((await session(request(DB,'/api/session',token))).status,200);
 assert.equal((await session(request(DB,'/api/session',blockedToken))).status,401);
 assert.equal((await session(request(DB,'/api/session',token2))).status,200);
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
 // Reviewed lifetime restrictions must survive recovery without blocking dismissed allegations.
 assert.equal((await session(request(DB,'/api/session',blockedToken))).status,401);
 assert.equal((await session(request(DB,'/api/session',token2))).status,200);
 assert.deepEqual(await rows(DB,"SELECT account_id,kind,reason,revoked_at FROM account_restrictions ORDER BY account_id"),[{account_id:'blocked',kind:'permanent',reason:'confirmed_fraud',revoked_at:null}]);
 assert.deepEqual(await rows(DB,"SELECT target_id,reason_code FROM admin_audit ORDER BY target_id"),[{target_id:'fictional-confirmed',reason_code:'confirmed'},{target_id:'fictional-dismissed',reason_code:'dismissed'}]);
 await assert.rejects(async()=>DB.prepare("UPDATE fraud_review_decisions SET outcome='dismissed' WHERE review_id='fictional-confirmed'").run(),/decision is immutable/i);
 // Check actual server authorization against restored data before session sanitization.
 const docPath='/api/documents?workspace=wa&key=customers';
 const owned=await documents(request(DB,docPath,token));
 assert.equal(owned.status,200);
 const doc=await owned.json();
 assert.equal(doc.revision,3);
 assert.deepEqual(doc.payload,[{name:'Fictional client A'}]);
 assert.equal((await documents(request(DB,docPath,token2))).status,404);
 // New privacy-sensitive pilot records must survive recovery and remain isolated.
 const feedbackRequest=(workspace,t)=>{const ctx=request(DB,'/api/pilot-feedback?workspace='+workspace,t);return {...ctx,env:{...ctx.env,CUSTOMER_PILOT_ENABLED:'true',PILOT_FEEDBACK_ENABLED:'true'}};};
 const ownFeedback=await feedback(feedbackRequest('wa',token));
 assert.equal(ownFeedback.status,200);
 assert.equal((await ownFeedback.json()).feedback.ease,4);
 assert.equal((await feedback(feedbackRequest('wa',token2))).status,403);
 const otherFeedback=await feedback(feedbackRequest('wb',token2));
 assert.equal(otherFeedback.status,200);
 assert.equal((await otherFeedback.json()).feedback.ease,2);
 const history=await rows(DB,'SELECT id,cancelled_at FROM workspace_deletion_requests WHERE workspace_id=? ORDER BY requested_at','wa');
 assert.deepEqual(history,[{id:'fictional-cancelled',cancelled_at:now-10},{id:'fictional-pending',cancelled_at:null}]);
 // The restored partial UNIQUE index still prevents a second pending deletion request.
 await assert.rejects(async()=>DB.prepare('INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at) VALUES (?,?,?,?)').bind('fictional-duplicate','wa','a',now).run(),/UNIQUE constraint failed/i);
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM workspace_deletion_requests WHERE workspace_id=?','wa'))[0].n,2);
 // Recovery must invalidate ALL pre-restore login transactions and sessions before reopening.
 await DB.batch([DB.prepare('UPDATE account_sessions SET revoked_at=? WHERE revoked_at IS NULL').bind(now),
  DB.prepare('DELETE FROM oidc_login_state')]);
 for(const t of [token,token2,blockedToken])assert.equal((await session(request(DB,'/api/session',t))).status,401);
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM oidc_login_state'))[0].n,0);
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 // No migration should be re-applied after a full restore.
 await close();
 cli(restored,['migrations','apply','DB','--persist-to',restored.state]);
 DB=await connect(restored);
 assert.deepEqual((await rows(DB,'SELECT name FROM d1_migrations ORDER BY id')).map(r=>r.name),files);
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM workspace_documents'))[0].n,2);
 console.log('PASS: full logical backup, separate local D1 restore, schema/data/migration comparison, workspace and feedback isolation, deletion-request history/constraints, reviewed fraud restrictions and audit history, preservation of records, session invalidation and repeat migration.');
}finally{
 await close();
 rmSync(dir,{recursive:true,force:true});
}
