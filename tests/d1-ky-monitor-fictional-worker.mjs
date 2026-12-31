// Actual local D1 runtime only; separate fixture marker and no provider calls.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,copyFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import worker from '../rehearsals/ky-monitor-fictional-worker.js';
import {openKyMonitorJournal} from '../server-preparation/ky-monitor-journal.js';
const installation=process.env.D1_TOOL_ROOT;
assert.ok(installation&&isAbsolute(installation));
const wrangler=join(installation,'node_modules','.bin','wrangler');
const {getPlatformProxy}=createRequire(join(installation,'node_modules','wrangler','package.json'))('wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-monitor-worker-local-'));
const config=join(dir,'wrangler.json'),state=join(dir,'state');
const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CF_|CLOUDFLARE_)/i.test(name)));
Object.assign(env,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
let proxy;
try{
 mkdirSync(join(dir,'migrations'));
 copyFileSync(fileURLToPath(new URL('../rehearsals/ky-monitor-fictional-schema.sql',import.meta.url)),join(dir,'migrations','0001_fixture.sql'));
 writeFileSync(config,JSON.stringify({name:'businesscheck-monitor-worker-fictional-local',compatibility_date:'2025-11-01',d1_databases:[{binding:'LAB_DB',database_name:'fictional-monitor-only',database_id:'00000000-0000-4000-8000-000000000103',migrations_dir:'migrations'}]}));
 execFileSync(wrangler,['d1','migrations','apply','LAB_DB','--local','--config',config,'--persist-to',state],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:120000});
 proxy=await getPlatformProxy({configPath:config,persist:{path:join(state,'v3')},remoteBindings:false});
 const {LAB_DB}=proxy.env,token='e'.repeat(64),digest=createHash('sha256').update(token).digest('hex');
 const bindings={LAB_DB,KY_LAB_ENABLED:'true',KY_LAB_TRIGGER_DIGEST:digest};
 const req=(body)=>new Request('https://isolated.invalid/run-fictional-monitor',{method:'POST',headers:{Authorization:'Bearer '+token},...(body===undefined?{}:{body})});
 await assert.rejects(openKyMonitorJournal(LAB_DB,{}),/Wrong monitoring journal/);
 assert.equal((await worker.fetch(req('x'),bindings)).status,400);
 assert.deepEqual((await LAB_DB.prepare('SELECT COUNT(*) AS n FROM ky_monitor_fictional_attempt').all()).results,[{n:0}]);
 const emptyRequest=req('');assert.notEqual(emptyRequest.body,null);
 const r=await worker.fetch(emptyRequest,bindings);assert.equal(r.status,200,JSON.stringify(await r.clone().json()));
 const b=await r.json();assert.deepEqual(b,{fictional:true,paymentAllowed:false,state:'fixture_passed',rolePairsChecked:25,sampleRuns:5,originalWatchRecords:8,appendOnlyDispositions:5,simulatedTransportAttempts:2,actualProviderRequests:0,actualHumanAcknowledgement:false,actualScheduleVerified:false});
 assert.equal((await worker.fetch(req(),bindings)).status,409);
 assert.deepEqual((await LAB_DB.prepare('SELECT state FROM ky_monitor_fictional_attempt').all()).results,[{state:'passed'}]);
 console.log('PASS: complete isolated Worker handler using actual disposable Wrangler D1; no remote or external calls.');
}finally{if(proxy)await proxy.dispose();rmSync(dir,{recursive:true,force:true});}
