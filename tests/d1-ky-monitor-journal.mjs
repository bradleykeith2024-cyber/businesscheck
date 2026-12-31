// Real local Wrangler/D1 journal rehearsal. Fictional records only, no credentials,
// no remote DB, provider traffic, scheduler, or production migration.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openKyMonitorJournal} from '../server-preparation/ky-monitor-journal.js';

const installation=process.env.D1_TOOL_ROOT;
assert.ok(installation&&isAbsolute(installation),'Pinned local Wrangler required');
const wrangler=join(installation,'node_modules','.bin','wrangler');
const {getPlatformProxy}=createRequire(join(installation,'node_modules','wrangler','package.json'))('wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-ky-monitor-local-'));
const config=join(dir,'wrangler.json'),state=join(dir,'state');
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
const hour=3600,base=1800000000;
const expected=(state)=>({state,paymentAllowed:false});
let proxy;
try{
 mkdirSync(join(dir,'journal-migrations'));
 copyFileSync(fileURLToPath(new URL('../server-preparation/ky-monitor-journal-proposal.sql',import.meta.url)),
  join(dir,'journal-migrations','0001_fictional_monitor_journal.sql'));
 writeFileSync(config,JSON.stringify({name:'businesscheck-fictional-monitor-only',compatibility_date:'2025-11-01',d1_databases:[
  {binding:'JOURNAL',database_name:'fictional-monitor-journal',database_id:'00000000-0000-4000-8000-000000000101',migrations_dir:'journal-migrations'},
  {binding:'CUSTOMER',database_name:'fictional-customer-db',database_id:'00000000-0000-4000-8000-000000000102'}
 ]}));
 execFileSync(wrangler,['d1','migrations','apply','JOURNAL','--local','--config',config,'--persist-to',state],
  {cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:120000});
 proxy=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});
 const {JOURNAL,CUSTOMER}=proxy.env;
 assert.equal((await JOURNAL.prepare('INSERT INTO ky_monitor_baseline VALUES(1,?)').bind(base).run()).success,true);
 assert.equal((await CUSTOMER.prepare('CREATE TABLE accounts(id TEXT PRIMARY KEY)').run()).success,true);
 assert.equal((await CUSTOMER.prepare("INSERT INTO accounts VALUES('fictional-owner')").run()).success,true);
 const original=(await CUSTOMER.prepare('SELECT id FROM accounts').all()).results;
 await assert.rejects(openKyMonitorJournal(JOURNAL,JOURNAL),/Separate monitoring journal/);
 await assert.rejects(openKyMonitorJournal(CUSTOMER,JOURNAL),/Wrong monitoring journal/);
 const j=await openKyMonitorJournal(JOURNAL,CUSTOMER);
 const claim=await Promise.all([j.claim(base+60),j.claim(base+60)]);
 assert.equal(claim.filter(x=>x===base).length,1);
 assert.equal(claim.filter(x=>x===null).length,1);
 assert.equal(await j.scan(base,'clean',base+61),true);
 assert.equal(await j.sendClaim(base,base+62),false);
 assert.deepEqual(await j.watch(base+1199,base),expected('watch_window_missed'));
 assert.deepEqual(await j.watch(base+1200,base),expected('healthy'));
 assert.deepEqual(await j.heartbeat(base+1499,base),expected('heartbeat_not_due'));
 assert.deepEqual(await j.heartbeat(base+1500,base),expected('watch_coverage_verified'));
 assert.deepEqual(await j.heartbeat(base+3300,base),expected('escalation_required'));
 assert.deepEqual(await j.watch(base+3300,base),expected('watch_window_missed'));

 const review=base+hour;
 assert.equal(await j.claim(review+60),review);
 assert.equal(await j.scan(review,'review',review+61),true);
 assert.equal(await j.sendClaim(review,review+62),true);
 assert.equal(await j.sendClaim(review,review+63),false);
 assert.equal(await j.record(review,'queued_unverified',review+64),true);
 assert.equal(await j.record(review,'provider_reported_delivered',review+65),false);
 assert.equal(await j.acknowledge(review,'not a valid actor',review+66),false);
 assert.deepEqual(await j.watch(review+1200,base),expected('healthy'));
 assert.deepEqual(await j.watch(review+3000,base),expected('escalation_required'));
 assert.deepEqual(await j.watch(review+3001,base),expected('watch_already_recorded'));
 assert.equal(await j.acknowledge(review,'fictional-owner',review+3100),true);
 assert.equal(await j.acknowledge(review,'another-owner',review+3101),false);
 const receipt=(await JOURNAL.prepare('SELECT scan_state,transport_state,acknowledged_by FROM ky_monitor_runs WHERE slot=?').bind(review).all()).results;
 assert.equal(receipt.length,1);
 assert.equal(receipt[0].transport_state,'queued_unverified');
 assert.equal(receipt[0].acknowledged_by,'fictional-owner');

 const clean=base+2*hour;
 assert.equal(await j.claim(clean+60),clean);
 assert.equal(await j.scan(clean,'clean',clean+61),true);
 assert.deepEqual(await j.watch(clean+1200,base),expected('healthy'));
 const missed=base+3*hour;
 // Missed scan: the independent watch records the gap before a late claim.
 assert.deepEqual(await j.watch(missed+1200,base),expected('escalation_required'));
 assert.equal(await j.claim(missed+1201),null);
 const uncertain=base+4*hour;
 assert.equal(await j.claim(uncertain+60),uncertain);
 assert.equal(await j.scan(uncertain,'review',uncertain+61),true);
 assert.equal(await j.sendClaim(uncertain,uncertain+62),true);
 assert.equal(await j.claim(uncertain+3000),null);
 assert.equal(await j.acknowledge(uncertain,'fictional-owner',uncertain+3000),false);
 assert.deepEqual(await j.watch(uncertain+3000,base),expected('escalation_required'));
 const later=base+5*hour;
 assert.equal(await j.claim(later+60),later);
 assert.equal(await j.scan(later,'clean',later+61),true);
 assert.deepEqual(await j.watch(later+1200,base),expected('escalation_required'));
 const watchBefore=(await JOURNAL.prepare('SELECT * FROM ky_monitor_watch ORDER BY slot').all()).results;
 assert.deepEqual(await j.heartbeat(later+1500,base),expected('escalation_required'));
 assert.deepEqual((await JOURNAL.prepare('SELECT * FROM ky_monitor_watch ORDER BY slot').all()).results,watchBefore);
 // A separate D1 binding has no customer tables; the fixture customer database
 // is unchanged by any journal state transition.
 assert.deepEqual((await CUSTOMER.prepare('SELECT id FROM accounts').all()).results,original);
 assert.equal((await JOURNAL.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='accounts'").all()).results[0].n,0);
 assert.equal((await CUSTOMER.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='ky_monitor_runs'").all()).results[0].n,0);
 // D1 restricts maintenance PRAGMAs. Assert the actual durable rows and
 // immutable states instead of attempting to bypass D1's authorization.
 assert.deepEqual((await JOURNAL.prepare('SELECT transport_state FROM ky_monitor_runs ORDER BY slot').all()).results.map(r=>r.transport_state),
  ['no_send','queued_unverified','no_send','sending','no_send']);
 assert.equal((await JOURNAL.prepare('SELECT COUNT(*) AS n FROM ky_monitor_watch').all()).results[0].n,7);
 assert.equal((await JOURNAL.prepare('SELECT COUNT(*) AS n FROM ky_monitor_watch WHERE state=?').bind('escalation_required').all()).results[0].n,4);
 // Verify the actual D1 SQL triggers, baseline pin and append-only
 // supervised disposition, not just the Node SQLite adapter.
 assert.equal(await j.baseline(base),base);
 await assert.rejects(j.baseline(base+hour),/Immutable monitoring baseline/);
 for(const statement of ["UPDATE ky_monitor_baseline SET start_slot="+(base+hour),"DELETE FROM ky_monitor_baseline","INSERT OR REPLACE INTO ky_monitor_baseline VALUES(1,"+(base+hour)+")"]){
  await assert.rejects(async()=>{const r=await JOURNAL.prepare(statement).run();if(r?.success!==true)throw Error('Rejected immutable baseline mutation');});
 }
 assert.equal(await j.review('scan_gap',missed,later,null,'fictional-owner',later+1501,base),true);
 assert.equal(await j.review('scan_gap',missed,later,null,'fictional-owner',later+1502,base),false);
 assert.equal(await j.review('run_failure',uncertain,later,null,'fictional-owner',later+1502,base),true);
 // Cannot fabricate a clean earlier run or replacement receipt.
 assert.equal((await JOURNAL.prepare('SELECT COUNT(*) AS n FROM ky_monitor_runs WHERE slot=?').bind(missed).all()).results[0].n,0);
 const ambiguous=(await JOURNAL.prepare('SELECT transport_state,acknowledged_at FROM ky_monitor_runs WHERE slot=?').bind(uncertain).all()).results[0];
 assert.equal(ambiguous.transport_state,'sending');assert.equal(ambiguous.acknowledged_at,null);
 assert.equal(await j.review('watch_gap',base+1800,later,later+1800,'fictional-owner',later+1503,base),false);
 assert.deepEqual(await j.watch(later+3000,base),expected('healthy'));
 assert.equal(await j.review('watch_gap',base+1800,later,later+1800,'fictional-owner',later+3001,base),true);
 assert.equal(await j.review('watch_escalation',review+1800,later,later+1800,'fictional-owner',later+3002,base),true);
 assert.equal((await JOURNAL.prepare('SELECT COUNT(*) AS n FROM ky_monitor_dispositions').all()).results[0].n,4);
 assert.equal((await JOURNAL.prepare('SELECT state FROM ky_monitor_watch WHERE slot=?').bind(review+1800).all()).results[0].state,'escalation_required');
 assert.deepEqual(await j.heartbeat(later+3300,base),expected('escalation_required')); // other historical exceptions remain
 for(const statement of ["UPDATE ky_monitor_dispositions SET reviewed_by='another-owner'","DELETE FROM ky_monitor_dispositions","INSERT OR REPLACE INTO ky_monitor_dispositions SELECT * FROM ky_monitor_dispositions"]){
  await assert.rejects(async()=>{const r=await JOURNAL.prepare(statement).run();if(r?.success!==true)throw Error('Rejected immutable disposition mutation');});
 }
 assert.deepEqual((await CUSTOMER.prepare('SELECT id FROM accounts').all()).results,original);
 console.log('PASS: isolated disposable D1 journal, concurrent claim, no-send clean scan, durable uncertain delivery, owner receipt, missed/overdue escalation, historical unresolved issue, independent heartbeat, immutable baseline/disposition and unchanged separate customer fixture. No remote calls.');
}finally{
 if(proxy)await proxy.dispose();
 rmSync(dir,{recursive:true,force:true});
}
