// Local-only backup recovery rehearsal. Uses fake IDs, fictional records and no remote credentials.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkFixtureSessions} from '../scripts/recovery-remote-drill-core.mjs';
import {fictionalSeedSql} from '../scripts/recovery-remote-fixture.mjs';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as documents} from '../functions/api/documents.js';
import {summarizeFinances} from '../financial-summary.js';
import {validFinancialPayload} from '../server-preparation/financial-validation.js';
import {onRequestGet as feedback} from '../functions/api/pilot-feedback.js';

const install=process.env.D1_TOOL_ROOT;
assert.ok(install&&isAbsolute(install),'Provide the pinned local Wrangler installation');
const {getPlatformProxy}=createRequire(join(install,'node_modules','wrangler','package.json'))('wrangler');
const wrangler=join(install,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-d1-recovery-'));
const schema=fileURLToPath(new URL('../database/',import.meta.url));
const files=readdirSync(schema).filter(name=>/^\d{3}_.*\.sql$/.test(name)).sort();
assert.ok(files.length>0&&files.every(name=>/^\d{3}_[a-z0-9_]+\.sql$/i.test(name)),'Migration filenames must meet remote adapter allowlist');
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
 // Exercise the exact SQL fixture used by the future isolated remote adapter, against local D1 only.
 const seedFile=join(dir,'fictional-seed.sql');
 writeFileSync(seedFile,fictionalSeedSql(now),{mode:0o600});
 cli(src,['execute','DB','--file',seedFile,'--persist-to',src.state,'--yes']);
 let DB=await connect(src);
 assert.deepEqual(await rows(DB,'PRAGMA foreign_key_check'),[]);
 assert.equal((await session(request(DB,'/api/session',token))).status,200);
 assert.equal((await session(request(DB,'/api/session',blockedToken))).status,401);
 assert.equal((await session(request(DB,'/api/session',token2))).status,200);
 // Extend only this disposable local source; the reviewed remote fixture remains unchanged.
 const profile={name:'Fictional B',industry:'Cleaning',services:'Office cleaning',businessStage:'team',biggestChallenge:'finances',desiredOutcome:'jobs',customerCountBand:'11-50'};
 const linkedCustomer={id:'fixture-b',name:'Fictional client B',status:'active'};
 const quote={id:'fixture-quote',customerId:linkedCustomer.id,customer:linkedCustomer.name,status:'accepted',createdAt:'2026-12-26T10:00:00Z',items:[{description:'Fictional service',quantity:2,price:4500}],subtotal:9000,taxCents:0,total:9000};
 const linkedDraft={quotes:[quote],invoices:[{...quote,id:'fixture-invoice',quoteId:quote.id,status:'issued',paidCents:3000,payments:[{id:'fixture-payment',amountCents:3000,recordedAt:quote.createdAt}]}]};
 assert.ok(validFinancialPayload(linkedDraft));
 await DB.batch([
  DB.prepare("UPDATE workspace_documents SET payload=?,revision=revision+1 WHERE workspace_id='wb' AND document_key='customers'").bind(JSON.stringify({records:[linkedCustomer]})),
  DB.prepare("INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES('wb','profile',?,2)").bind(JSON.stringify(profile)),
  DB.prepare("INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES('wb','drafts',?,5)").bind(JSON.stringify(linkedDraft))
 ]);
 const expected=await snapshot(DB);
 // Exercise the remote drill guard against the actual migrated fixture before export.
 checkFixtureSessions(await rows(DB,'SELECT account_id,revoked_at FROM account_sessions'),
  await rows(DB,'SELECT 1 AS present FROM oidc_login_state'));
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
 for(const [key,payload,revision] of [['profile',profile,2],['drafts',linkedDraft,5],['customers',{records:[linkedCustomer]},3]]){
  const path='/api/documents?workspace=wb&key='+key;
  assert.equal((await documents(request(DB,path,token))).status,404);
  const response=await documents(request(DB,path,token2));assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{payload,revision});
 }
 const restoredReport=summarizeFinances(linkedDraft,{},'2026-12');
 assert.equal(restoredReport.received,3000);assert.equal(restoredReport.outstanding,6000);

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
 assert.equal((await rows(DB,'SELECT COUNT(*) AS n FROM workspace_documents'))[0].n,4);
 console.log('PASS: full logical backup, separate local D1 restore, schema/data/migration comparison, workspace and feedback isolation, deletion-request history/constraints, reviewed fraud restrictions and audit history, preservation of records, session invalidation and repeat migration.');
}finally{
 await close();
 rmSync(dir,{recursive:true,force:true});
}
