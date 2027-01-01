import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectKyHeartbeatRunCoverage as check} from '../server-preparation/ky-heartbeat-run-coverage.js';
const base=1800000000-1800000000%3600,now=base+50*60,due=base+27*60,hash='a'.repeat(40);
const iso=t=>new Date(t*1000).toISOString().replace('.000Z','Z');
function fixture(){
 const run={id:123,path:'.github/workflows/ky-monitor-independent-heartbeat.yml',
  event:'schedule',head_branch:'main',head_sha:hash,run_attempt:1,created_at:iso(due+60),
  run_started_at:iso(due+120),updated_at:iso(due+180),status:'completed',conclusion:'success'};
 const job={run_id:123,name:'heartbeat',status:'completed',conclusion:'success',
  started_at:iso(due+120),completed_at:iso(due+180),steps:[
   {name:'Read-only independently scheduled heartbeat',status:'completed',conclusion:'success'}]};
 const f={runs:{total_count:1,workflow_runs:[run]},jobs:{total_count:1,jobs:[job]},calls:[]};
 f.fetcher=async(url,opts)=>{f.calls.push(url);
  assert.equal(new URL(url).origin,'https://api.github.com');assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,undefined);
  return Response.json(url.includes('/workflows/')?f.runs:f.jobs)};
 f.run=(overrides={})=>check({now,baseline:base,reviewedMainSha:hash,fetcher:f.fetcher,...overrides});
 return f;
}
test('only timely actual successful scheduled heartbeat with matching main and executed step is verified',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{state:'verified',escalationRequired:false,paymentAllowed:false});
 assert.equal(f.calls.length,2);assert.equal(new URL(f.calls[0]).searchParams.get('event'),'schedule');
});
test('total scheduler outage missing record is escalation and makes one unauthenticated GET',async()=>{
 const f=fixture();f.runs={total_count:0,workflow_runs:[]};
 assert.equal((await f.run()).state,'scheduled_run_missing');assert.equal(f.calls.length,1);
});
test('ambiguous or paginated results, stale/late/retried/wrong main and failed runs escalate',async()=>{
 for(const change of [f=>f.runs.total_count=2,f=>f.runs.workflow_runs[0].head_sha='b'.repeat(40),
  f=>f.runs.workflow_runs[0].run_attempt=2,f=>f.runs.workflow_runs[0].created_at=iso(due-1),
  f=>f.runs.workflow_runs[0].run_started_at=iso(due+601),
  f=>f.runs.workflow_runs[0].conclusion='failure',f=>f.runs.workflow_runs[0].event='workflow_dispatch']){
  const f=fixture();change(f);assert.equal((await f.run()).escalationRequired,true);assert.equal(f.calls.length,1);
 }
});
test('skipped job, skipped heartbeat step, job mismatch and API outage escalate',async()=>{
 for(const change of [f=>f.jobs.jobs[0].conclusion='skipped',f=>f.jobs.jobs[0].steps[0].conclusion='skipped',
  f=>f.jobs.jobs[0].run_id=124,f=>f.jobs.total_count=2]){
  const f=fixture();change(f);assert.equal((await f.run()).escalationRequired,true);assert.equal(f.calls.length,2);
 }
 const f=fixture();let calls=0;assert.equal((await f.run({fetcher:async()=>{calls++;return new Response('',{status:429})}})).state,'github_evidence_unavailable');assert.equal(calls,1);
});
test('never query before first expected heartbeat or outside watcher window',async()=>{
 const f=fixture();assert.equal((await f.run({now:base+20*60})).state,'before_first_expected_heartbeat');
 assert.equal((await f.run({now:base+49*60})).state,'watch_window_missed');assert.equal(f.calls.length,0);
 const next=fixture();assert.equal((await next.run({now:base+80*60})).escalationRequired,true);
});
