import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {scheduledKyMonitor,acknowledgeKyMonitor,reviewKyMonitorException} from '../server-preparation/ky-monitor-scheduled.js';
import {inspectKyRenewalHolds} from '../server-preparation/stripe-live-ky-hold-monitor.js';
import {openKyMonitorJournal} from '../server-preparation/ky-monitor-journal.js';
const origin='https://businesscheckai.com',scanToken='1'.repeat(64),watchToken='2'.repeat(64),humanToken='3'.repeat(64),heartbeatToken='4'.repeat(64),to='support@businesscheckai.com';
const hash=v=>createHash('sha256').update(v).digest('hex');
const base=Math.floor(Date.now()/3600000)*3600;
function adapter(sql){
 const prepare=(q,args=[])=>({bind(...a){return prepare(q,a)},async all(){return {success:true,results:sql.prepare(q).all(...args)}},async first(){return sql.prepare(q).get(...args)??null}});
 return {prepare};
}
const empty=kind=>({monitorComplete:true,hasMore:false,nextCursor:null,checked:0,[kind==='hold'?'issues':'items']:[],paymentAllowed:false});
const review=()=>({...empty('hold'),checked:1,issues:[{attemptId:'private_fictional_reference',reason:'renewal_hold_missing'}]});
const accept=(state='delivered')=>Response.json({success:true,errors:[],result:{message_id:'private',delivered:state==='delivered'?[to]:[],queued:state==='queued'?[to]:[],permanent_bounces:state==='bounce'?[to]:[],suppressed_recipients:[]}});
function fixture(t){
 const journalSql=new DatabaseSync(':memory:'),customerSql=new DatabaseSync(':memory:');
 t.after(()=>{journalSql.close();customerSql.close();});
 journalSql.exec(readFileSync(new URL('../server-preparation/ky-monitor-journal-proposal.sql',import.meta.url),'utf8'));
 journalSql.prepare('INSERT INTO ky_monitor_baseline VALUES(1,?)').run(base);
 customerSql.exec('CREATE TABLE payment_sandbox_environment(id INTEGER); CREATE TABLE accounts(id TEXT); CREATE TABLE account_sessions(token_hash TEXT,account_id TEXT,created_at INTEGER,expires_at INTEGER,revoked_at INTEGER); CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,revoked_at INTEGER,starts_at INTEGER);');
 customerSql.prepare('INSERT INTO account_sessions VALUES(?,?,?, ?,NULL)').run(hash(humanToken),'authorized-owner',base-3600,base+86400);
 const f={journalSql,customerSql,time:base+60,reads:[],sends:[],hasIssue:false,malformed:false,accept:()=>accept()};
 f.env={DB:adapter(customerSql),KY_MONITOR_DB:adapter(journalSql),KY_MONITOR_AUTOMATION_ENABLED:'true',KY_MONITOR_SCHEDULE_ENABLED:'true',KY_MONITOR_WATCH_ENABLED:'true',KY_MONITOR_WATCH_START_SLOT:String(base),LIVE_KY_SCHEDULED_SCAN_ENABLED:'true',LIVE_KY_SCHEDULED_HOLD_READ_ENABLED:'true',
  LIVE_TAX_MODE:'stripe_automatic_exclusive',LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',KY_MONITOR_SCAN_TOKEN_DIGEST:hash(scanToken),KY_MONITOR_WATCH_TOKEN_DIGEST:hash(watchToken),KY_MONITOR_HEARTBEAT_TOKEN_DIGEST:hash(heartbeatToken),KY_MONITOR_HEARTBEAT_ENABLED:'true',
  KY_MONITOR_ACK_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',KY_MONITOR_ACK_ACCOUNTS:'["authorized-owner"]',
  KY_ALERT_DELIVERY_ENABLED:'true',KY_ALERT_CF_ACCOUNT:'a'.repeat(32),KY_ALERT_CF_TOKEN:'b'.repeat(40),KY_ALERT_FROM:'monitor@alerts.businesscheckai.com',KY_ALERT_TO:to};
 const deps={now:()=>f.time,holdReader:async q=>{assert.equal(q.operation,'scheduled');f.reads.push('hold');return f.malformed?{unexpected:'private'}:f.hasIssue?review():empty('hold')},
  releaseReader:async q=>{f.reads.push(q.kind);return empty(q.kind)},fetcher:async(url,options)=>{assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+f.env.KY_ALERT_CF_ACCOUNT+'/email/sending/send');assert.equal(options.method,'POST');assert.equal(journalSql.prepare('SELECT transport_state FROM ky_monitor_runs WHERE slot=?').get(f.time-f.time%3600).transport_state,'sending');f.sends.push(JSON.parse(options.body));return f.accept();}};
 f.invoke=(action='scan',{token=action==='scan'?scanToken:action==='watch'?watchToken:heartbeatToken,host=origin,env={},body={action},headers={},holdReader=deps.holdReader,stripeFetcher}={})=>scheduledKyMonitor({...deps,holdReader,fetcher:stripeFetcher?async(url,options)=>url.startsWith('https://api.stripe.com/')?stripeFetcher(url,options):deps.fetcher(url,options):deps.fetcher,env:{...f.env,...env},
  request:new Request(host+'/api/ky-monitor-operation',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers},body:JSON.stringify(body)})});
 f.ack=(slot=base,{env={},token=humanToken,body={slot,confirmation:'I RECEIVED THE INTERNAL MONITOR ALERT'},host=origin,requestOrigin=origin,headers={}}={})=>acknowledgeKyMonitor({now:()=>f.time,env:{...f.env,...env},request:new Request(host+'/api/ky-monitor-ack',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+token,...headers},body:JSON.stringify(body)})});
 f.review=(body,{env={},token=humanToken,requestOrigin=origin,headers={}}={})=>reviewKyMonitorException({now:()=>f.time,env:{...f.env,KY_MONITOR_REVIEW_ENABLED:'true',KY_MONITOR_REVIEW_ACCOUNTS:'["authorized-owner"]',...env},request:new Request(origin+'/api/ky-monitor-review',{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+token,...headers},body:JSON.stringify({confirmation:'I REVIEWED THE MONITORING EXCEPTION AND NO PAYMENT ACTION IS AUTHORIZED',...body})})});
 f.row=slot=>journalSql.prepare('SELECT * FROM ky_monitor_runs WHERE slot=?').get(slot??base);
 f.count=()=>journalSql.prepare('SELECT COUNT(*) AS n FROM ky_monitor_runs').get().n;
 return f;
}
test('default-closed and purpose-separated authorizations never claim, scan, or send when denied',async t=>{
 const f=fixture(t);
 for(const [action,patch,status] of [
  ['scan',{env:{KY_MONITOR_AUTOMATION_ENABLED:'false'}},503],
  ['scan',{env:{KY_MONITOR_SCHEDULE_ENABLED:'false'}},503],
  ['scan',{env:{LIVE_KY_SCHEDULED_SCAN_ENABLED:'false'}},503],
  ['scan',{env:{LIVE_KY_SCHEDULED_HOLD_READ_ENABLED:'false'}},503],
  ['scan',{token:watchToken},401],
  ['watch',{token:scanToken},401],
  ['scan',{env:{KY_MONITOR_WATCH_TOKEN_DIGEST:hash(scanToken)}},401],
  ['scan',{headers:{Cookie:'__Host-bc_session='+humanToken}},401],
  ['scan',{body:{action:'scan',slot:base}},401],
  ['scan',{host:'https://businesscheck.pages.dev'},503],
  ['watch',{env:{KY_MONITOR_WATCH_ENABLED:'false'}},503],
  ['scan',{env:{KY_MONITOR_DB:f.env.DB}},503]
 ])assert.equal((await f.invoke(action,patch)).status,status);
 assert.equal(f.count(),0);assert.deepEqual(f.reads,[]);assert.deepEqual(f.sends,[]);
});
test('complete clean scan is durably recorded and a concurrent or repeated hourly scan cannot resend',async t=>{
 const f=fixture(t);const results=await Promise.all([f.invoke(),f.invoke()]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal(f.count(),1);assert.equal(f.row().scan_state,'clean');assert.equal(f.row().transport_state,'no_send');
 assert.deepEqual(f.reads,['hold','renewal','refund','observation']);assert.equal(f.sends.length,0);
 assert.equal((await f.invoke()).status,409);assert.equal(f.reads.length,4);
 f.time=base+3000;const w=await f.invoke('watch');assert.equal(w.status,200);assert.deepEqual(await w.json(),{state:'healthy',paymentAllowed:false});
});
test('queued result is a failed invocation until actual owner receipt; acknowledgement preserves provider state and cannot be replayed',async t=>{
 const f=fixture(t);f.hasIssue=true;f.accept=()=>accept('queued');
 const r=await f.invoke();assert.equal(r.status,503);assert.deepEqual(await r.json(),{state:'queued_unverified',acknowledged:false,paymentAllowed:false});
 assert.equal(f.sends.length,1);assert.match(f.sends[0].text,/Operational scan interval/);assert.match(f.sends[0].text,/Checkout holds: 1 review item/);
 assert.doesNotMatch(f.sends[0].text,/private_fictional_reference/);
 assert.equal(f.row().acknowledged_at,null);assert.equal(f.row().transport_state,'queued_unverified');
 assert.equal((await f.invoke()).status,409);assert.equal(f.sends.length,1);
 for(const o of [{token:scanToken},{env:{KY_MONITOR_ACK_ACCOUNTS:'["other"]'}},{body:{slot:base,confirmation:'RETRY PAYMENT'}},{requestOrigin:'https://example.com'},{headers:{Authorization:'Bearer '+scanToken}}]){
  assert.notEqual((await f.ack(base,o)).status,200);
 }
 assert.equal(f.row().acknowledged_at,null);
 const a=await f.ack();assert.equal(a.status,200);assert.deepEqual(await a.json(),{acknowledged:true,paymentAllowed:false});
 assert.equal(f.row().acknowledged_by,'authorized-owner');assert.equal(f.row().transport_state,'queued_unverified');
 assert.equal((await f.ack()).status,409);
 f.time=base+3000;assert.equal((await f.invoke('watch')).status,200);
});
test('provider reported delivery is not human acknowledgement; independent watch escalates after deadline',async t=>{
 const f=fixture(t);f.hasIssue=true;const s=await f.invoke();assert.equal(s.status,200);assert.equal((await s.json()).acknowledged,false);
 f.time=base+3000;const w=await f.invoke('watch');assert.equal(w.status,503);assert.equal((await w.json()).state,'escalation_required');
 assert.equal(f.journalSql.prepare('SELECT state FROM ky_monitor_watch').get().state,'escalation_required');assert.equal(f.sends.length,1);
 // A new clean interval never masks the older overdue acknowledgement.
 f.time=base+3660;f.hasIssue=false;assert.equal((await f.invoke()).status,200);
 f.time=base+6600;assert.equal((await f.invoke('watch')).status,503);assert.equal(f.sends.length,1);
});
test('missing scan, abandoned claim, failed delivery and malformed coverage require escalation without retries',async t=>{
 const f=fixture(t);f.time=base+3000;assert.equal((await f.invoke('watch')).status,503);assert.equal(f.count(),0);
 f.time=base+3700;const journal=await openKyMonitorJournal(f.env.KY_MONITOR_DB,f.env.DB);assert.equal(await journal.claim(f.time),base+3600);
 f.time=base+6600;assert.equal((await f.invoke('watch')).status,503);assert.equal((await f.invoke()).status,503);assert.equal(f.sends.length,0);
 f.time=base+7260;f.malformed=true;f.accept=()=>accept('bounce');const r=await f.invoke();assert.equal(r.status,503);
 assert.equal(f.row(base+7200).scan_state,'incomplete');assert.equal(f.row(base+7200).transport_state,'delivery_failed');
 assert.equal(f.sends.length,1);assert.match(f.sends[0].text,/incomplete or unverified/);assert.doesNotMatch(f.sends[0].text,/private|Checkout holds:/);
 assert.equal((await f.ack(base+7200)).status,409);assert.equal((await f.invoke()).status,409);
 f.time=base+10200;assert.equal((await f.invoke('watch')).status,503);assert.equal(f.sends.length,1);
});
test('wrong or contaminated journal is refused; failed transport record leaves immutable ambiguous send claim',async t=>{
 const f=fixture(t);f.journalSql.exec('CREATE TABLE accounts(id INTEGER)');
 assert.equal((await f.invoke()).status,503);assert.equal(f.count(),0);f.journalSql.exec('DROP TABLE accounts');
 const journal=await openKyMonitorJournal(f.env.KY_MONITOR_DB,f.env.DB);
 assert.equal(await journal.claim(base+60),base);assert.equal(await journal.scan(base,'review',base+61),true);
 assert.equal(await journal.sendClaim(base,base+62),true);assert.equal(await journal.sendClaim(base,base+63),false);
 assert.equal(await journal.record(base,'arbitrary',base+64),false);
 assert.equal(f.row().transport_state,'sending');assert.equal((await f.invoke()).status,409);
 f.time=base+3000;assert.equal((await f.invoke('watch')).status,503);assert.equal(f.sends.length,0);
});

test('independent heartbeat requires all three distinct credentials and its own gate',async t=>{
 const f=fixture(t);
 f.time=base+1500;
 for(const options of [{token:scanToken},{token:watchToken},{env:{KY_MONITOR_HEARTBEAT_ENABLED:'false'}},{env:{KY_MONITOR_HEARTBEAT_TOKEN_DIGEST:hash(scanToken)}},{env:{KY_MONITOR_WATCH_TOKEN_DIGEST:undefined}},{headers:{Cookie:'__Host-bc_session='+humanToken}},{body:{action:'heartbeat',slot:base}}]){
  assert.notEqual((await f.invoke('heartbeat',options)).status,200);
 }
 assert.equal((await f.invoke('scan',{token:heartbeatToken})).status,401);
 assert.equal((await f.invoke('watch',{token:heartbeatToken})).status,401);
 assert.equal(f.count(),0);assert.deepEqual(f.reads,[]);assert.deepEqual(f.sends,[]);
 assert.equal(f.journalSql.prepare('SELECT COUNT(*) AS n FROM ky_monitor_watch').get().n,0);
});
test('heartbeat verifies timely watchdog slots, never writes, and preserves historical gaps',async t=>{
 const f=fixture(t);
 assert.equal((await f.invoke()).status,200);
 f.time=base+1199;const early=await f.invoke('watch');assert.equal(early.status,503);assert.equal((await early.json()).state,'watch_window_missed');
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,200);
 const notDue=await f.invoke('heartbeat');assert.equal(notDue.status,503);assert.equal((await notDue.json()).state,'heartbeat_not_due');
 f.time=base+1500;const verified=await f.invoke('heartbeat');
 assert.equal(verified.status,200);assert.deepEqual(await verified.json(),{state:'watch_coverage_verified',paymentAllowed:false});
 // The second watch is missing. A late record cannot satisfy the deadline.
 f.time=base+3300;assert.equal((await f.invoke('heartbeat')).status,503);
 f.time=base+3301;const missed=await f.invoke('watch');assert.equal(missed.status,503);assert.equal((await missed.json()).state,'watch_window_missed');
 assert.equal(f.journalSql.prepare('SELECT COUNT(*) AS n FROM ky_monitor_watch').get().n,1);
 assert.equal((await f.invoke('heartbeat')).status,503);
 // A later timely clean watch does not hide the prior missing interval.
 f.time=base+3660;assert.equal((await f.invoke()).status,200);
 f.time=base+4800;assert.equal((await f.invoke('watch')).status,200);
 f.time=base+5100;const before=f.journalSql.prepare('SELECT * FROM ky_monitor_watch ORDER BY slot').all();
 assert.equal((await f.invoke('heartbeat')).status,503);
 assert.deepEqual(f.journalSql.prepare('SELECT * FROM ky_monitor_watch ORDER BY slot').all(),before);
 assert.equal(f.sends.length,0);assert.equal(f.reads.length,8);
});
test('heartbeat preserves a historical escalation even after receipt and a new healthy watch',async t=>{
 const f=fixture(t);f.hasIssue=true;assert.equal((await f.invoke()).status,200);
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,200);
 f.time=base+3000;assert.equal((await f.invoke('watch')).status,503);
 assert.equal((await f.ack()).status,200);
 f.time=base+3660;f.hasIssue=false;assert.equal((await f.invoke()).status,200);
 f.time=base+4800;assert.equal((await f.invoke('watch')).status,200);
 f.time=base+5100;assert.equal((await f.invoke('heartbeat')).status,503);
 assert.equal(f.sends.length,1);
});
test('missed scan window cannot claim or invoke providers; late stored evidence cannot mask a gap',async t=>{
 const f=fixture(t);f.time=base+900;
 const late=await f.invoke();assert.equal(late.status,503);assert.deepEqual(await late.json(),{state:'scan_window_missed',paymentAllowed:false});
 assert.equal(f.count(),0);assert.equal(f.reads.length,0);
 // Defensive coverage check even when an old schema or imported journal contains a late row.
 f.journalSql.prepare("INSERT INTO ky_monitor_runs(slot,started_at,updated_at,scan_state,transport_state) VALUES(?,?,?,'clean','no_send')").run(base,base+901,base+902);
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,503);
 f.time=base+1500;assert.equal((await f.invoke('heartbeat')).status,503);
 assert.equal(f.sends.length,0);
});

test('an imported early or late watchdog record is not timely coverage',async t=>{
 const f=fixture(t);
 f.journalSql.prepare("INSERT INTO ky_monitor_watch VALUES(?,?,'healthy')").run(base,base+1199);
 f.journalSql.prepare("INSERT INTO ky_monitor_watch VALUES(?,?,'healthy')").run(base+1800,base+3301);
 f.time=base+3301;assert.equal((await f.invoke('heartbeat')).status,503);
 assert.equal(f.journalSql.prepare('SELECT COUNT(*) AS n FROM ky_monitor_watch').get().n,2);
});

test('bound baseline cannot be reset, removed or replaced; missing or mismatched baseline denies operation',async t=>{
 const f=fixture(t);
 assert.throws(()=>f.journalSql.prepare('UPDATE ky_monitor_baseline SET start_slot=?').run(base+3600),/immutable monitoring baseline/);
 assert.throws(()=>f.journalSql.prepare('DELETE FROM ky_monitor_baseline').run(),/immutable monitoring baseline/);
 assert.throws(()=>f.journalSql.prepare('INSERT OR REPLACE INTO ky_monitor_baseline VALUES(1,?)').run(base+3600),/immutable monitoring baseline/);
 assert.equal((await f.invoke('scan',{env:{KY_MONITOR_WATCH_START_SLOT:String(base+3600)}})).status,503);
 f.time=base+1200;assert.equal((await f.invoke('watch',{env:{KY_MONITOR_WATCH_START_SLOT:String(base-3600)}})).status,503);
 f.time=base+1500;assert.equal((await f.invoke('heartbeat',{env:{KY_MONITOR_WATCH_START_SLOT:String(base+3600)}})).status,503);
 assert.equal(f.count(),0);assert.equal(f.reads.length,0);
});
test('review requires independent operator privilege, historical exception and later complete evidence; no backfill or overwrite',async t=>{
 const f=fixture(t);
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,503);
 f.time=base+1500;assert.equal((await f.invoke('heartbeat')).status,503);
 f.time=base+3660;assert.equal((await f.invoke()).status,200);
 const gap={kind:'scan_gap',slot:base,evidenceSlot:base+3600,evidenceWatchSlot:null};
 for(const options of [{env:{KY_MONITOR_REVIEW_ENABLED:'false'}},{env:{KY_MONITOR_REVIEW_ACCOUNTS:'["other"]'}},{token:scanToken},{requestOrigin:'https://example.org'},{headers:{Authorization:'Bearer '+heartbeatToken}}])
  assert.notEqual((await f.review(gap,options)).status,200);
 assert.equal((await f.review({...gap,evidenceSlot:base+7200})).status,409);
 assert.equal((await f.review({...gap,kind:'run_failure'})).status,409);
 assert.equal((await f.review({...gap,confirmation:'AUTHORIZE PAYMENT'})).status,401);
 const done=await f.review(gap);assert.equal(done.status,200);assert.deepEqual(await done.json(),{reviewed:true,paymentAllowed:false});
 assert.equal((await f.review(gap)).status,409);
 assert.equal(f.row(base),undefined);
 const escalation={kind:'watch_escalation',slot:base,evidenceSlot:base+3600,evidenceWatchSlot:base+3600};
 assert.equal((await f.review(escalation)).status,409);
 f.time=base+4800;assert.equal((await f.invoke('watch')).status,200);
 assert.equal((await f.review(escalation)).status,200);
 const watchGap={...escalation,kind:'watch_gap',slot:base+1800};
 assert.equal((await f.review(watchGap)).status,200);
 assert.equal((await f.review({...watchGap,slot:base})).status,409);
 f.time=base+5100;const heartbeat=await f.invoke('heartbeat');
 assert.equal(heartbeat.status,200);assert.deepEqual(await heartbeat.json(),{state:'watch_coverage_reviewed',paymentAllowed:false});
 assert.equal(f.journalSql.prepare('SELECT state FROM ky_monitor_watch WHERE slot=?').get(base).state,'escalation_required');
 assert.equal(f.journalSql.prepare('SELECT * FROM ky_monitor_watch WHERE slot=?').get(base+1800),undefined);
 const dispositions=f.journalSql.prepare('SELECT * FROM ky_monitor_dispositions ORDER BY kind').all();
 assert.equal(dispositions.length,3);assert.ok(dispositions.every(r=>r.reviewed_by==='authorized-owner'&&r.evidence_slot===base+3600));
 assert.throws(()=>f.journalSql.exec('DELETE FROM ky_monitor_dispositions'),/immutable monitoring disposition/);
 assert.throws(()=>f.journalSql.exec("UPDATE ky_monitor_dispositions SET reviewed_by='other'"),/immutable monitoring disposition/);
 assert.throws(()=>f.journalSql.exec("INSERT OR REPLACE INTO ky_monitor_dispositions SELECT * FROM ky_monitor_dispositions"),/immutable monitoring disposition/);
 assert.equal(f.reads.length,4);assert.equal(f.sends.length,0);
});
test('review of unconfirmed delivery requires distinct manual evidence confirmation and never writes a receipt',async t=>{
 const f=fixture(t);f.hasIssue=true;f.accept=()=>accept('queued');assert.equal((await f.invoke()).status,503);
 f.time=base+3000;assert.equal((await f.invoke('watch')).status,503);
 f.time=base+3660;f.hasIssue=false;assert.equal((await f.invoke()).status,200);
 const review={kind:'unconfirmed_delivery',slot:base,evidenceSlot:base+3600,evidenceWatchSlot:null};
 assert.equal((await f.review(review)).status,401);
 assert.equal((await f.review({...review,confirmation:'I INDEPENDENTLY REVIEWED PROVIDER AND MAILBOX EVIDENCE; NO RECEIPT OR PAYMENT ACTION IS AUTHORIZED'})).status,200);
 assert.equal(f.row().transport_state,'queued_unverified');assert.equal(f.row().acknowledged_at,null);
 f.time=base+4800;assert.equal((await f.invoke('watch')).status,200);
 assert.equal(f.sends.length,1);
});
test('incomplete or failed scan must be separately reviewed, never converted to clean or retried',async t=>{
 const f=fixture(t);f.malformed=true;f.accept=()=>accept('bounce');assert.equal((await f.invoke()).status,503);
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,503);
 f.time=base+3660;f.malformed=false;assert.equal((await f.invoke()).status,200);
 const disposition={kind:'run_failure',slot:base,evidenceSlot:base+3600,evidenceWatchSlot:null};
 assert.equal((await f.review(disposition)).status,200);assert.equal((await f.review(disposition)).status,409);
 assert.equal(f.row().scan_state,'incomplete');assert.equal(f.row().transport_state,'delivery_failed');assert.equal(f.row().acknowledged_at,null);
 f.time=base+4800;assert.equal((await f.invoke('watch')).status,200);
 assert.equal(f.sends.length,1);
});

test('actual scheduled hold reader verifies the restricted account even with zero rows',async()=>{
 // This is a fictional local adapter and mocked response. No provider calls.
 const queries=[],calls=[];
 const db={prepare(q){queries.push(q);return {bind(){return this},async all(){return {success:true,results:[]}},async first(){return {n:3,guards:14,gross_triggers:2}}}}};
 const key='rk_live_'+'f'.repeat(28),account='acct_fictionalMonitor',env={DB:db,LIVE_KY_SCHEDULED_SCAN_ENABLED:'true',LIVE_KY_SCHEDULED_HOLD_READ_ENABLED:'true',
  LIVE_TAX_MODE:'stripe_automatic_exclusive',LIVE_TAX_ADMISSION_SCOPE:'kentucky_only',STRIPE_LIVE_MONITOR_READ_KEY:key,STRIPE_LIVE_ACCOUNT_ID:account,
  STRIPE_LIVE_RESTRICTED_KEY:'rk_live_'+'w'.repeat(28)};
 const request=new Request(origin+'/api/ky-monitor-operation');
 const read=async(response,patch={})=>inspectKyRenewalHolds({env:{...env,...patch},request,operation:'scheduled',limit:10,fetcher:async(url,options)=>{
  calls.push(url);assert.equal(url,'https://api.stripe.com/v1/account');assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer '+key);return response;
 }});
 const clean=await read(Response.json({object:'account',id:account}));assert.equal(clean.monitorComplete,true);assert.equal(clean.checked,0);assert.equal(calls.length,1);
 for(const response of [Response.json({object:'account',id:'acct_other'}),Response.json({object:'account',id:account,livemode:false}),Response.json({}, {status:401}),Response.json({unexpected:'fictional'})]){
  assert.equal((await read(response)).monitorComplete,false);
 }
 const before=calls.length;
 assert.equal((await read(Response.json({object:'account',id:account}),{STRIPE_LIVE_MONITOR_READ_KEY:env.STRIPE_LIVE_RESTRICTED_KEY})).monitorComplete,false);
 assert.equal(calls.length,before);assert.ok(queries.some(q=>q.includes('checkout_attempts')));
});


test('exhausted provider budget remains incomplete even when reader suppresses errors and alert reports delivery',async t=>{
 const f=fixture(t);let calls=0;
 const r=await f.invoke('scan',{stripeFetcher:async()=>{calls++;return Response.json({})},holdReader:async({fetcher})=>{
  for(let i=0;i<21;i++){try{await fetcher('https://api.stripe.com/v1/account',{method:'GET',redirect:'manual'});}catch{}}
  return empty('hold');
 }});
 assert.equal(r.status,503);assert.deepEqual(await r.json(),{state:'provider_reported_delivered',acknowledged:false,paymentAllowed:false});
 assert.equal(calls,20);assert.equal(f.row().scan_state,'incomplete');assert.equal(f.row().transport_state,'provider_reported_delivered');
 assert.equal(f.sends.length,1);assert.match(f.sends[0].text,/incomplete or unverified/);
 assert.equal((await f.invoke()).status,409);assert.equal(f.sends.length,1);
 f.time=base+1200;assert.equal((await f.invoke('watch')).status,503);
});
