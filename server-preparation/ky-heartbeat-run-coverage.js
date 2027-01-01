// Independent read-only evidence check. Run outside GitHub Actions, alongside
// an independently durable incident/notification path. No secret or payment
// APIs, no retries or user-controlled URLs, no raw IDs in returned status.
const endpoint='https://api.github.com/repos/bradleykeith2024-cyber/businesscheck/actions/';
const workflow='ky-monitor-independent-heartbeat.yml';
const path='.github/workflows/'+workflow;
const state=(name)=>({state:name,escalationRequired:name!=='verified',paymentAllowed:false});
const seconds=t=>Number.isSafeInteger(t)&&t>=0;
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const iso=t=>new Date(t*1000).toISOString();
function timestamp(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s))return NaN;
 return Date.parse(s)/1000;
}
const inRange=(t,lo,hi)=>seconds(t)&&t>=lo&&t<=hi;
export async function inspectKyHeartbeatRunCoverage({now,baseline,reviewedMainSha,fetcher=fetch}={}){
 try{
  // Run at :20 or :50 UTC, check the preceding heartbeat at :57 or :27.
  // This allows 23 minutes from expected start to inspection; the next
  // watcher records a new observation. Do not backfill missing intervals.
  if(!seconds(now)||!seconds(baseline)||baseline%3600!==0||!sha(reviewedMainSha))
   return state('configuration_unavailable');
  const minute=Math.floor(now/60)%60;
  if(![20,21,22,23,24,50,51,52,53,54].includes(minute))return state('watch_window_missed');
  const watch=Math.floor(now/1800)*1800+1200;
  const due=watch-23*60;
  if(due<baseline)return state('before_first_expected_heartbeat');
  const deadline=due+10*60;
  async function get(relative){
   const r=await fetcher(endpoint+relative,{method:'GET',redirect:'manual',
    headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'BusinessCheck-independent-review'},signal:AbortSignal.timeout(8000)});
   if(!r.ok)throw Error('GitHub evidence unavailable');
   return r.json();
  }
  // Filter on creation, not a run's name or newest success. The public
  // endpoint supports unauthenticated reads; rate-limit or transport failure
  // is escalation, not proof of absence or permission to try again.
  const query=new URLSearchParams({event:'schedule',branch:'main',created:iso(due)+'..'+iso(deadline),per_page:'10'});
  const result=await get('workflows/'+workflow+'/runs?'+query);
  if(!Number.isSafeInteger(result?.total_count)||!Array.isArray(result.workflow_runs)||
   result.total_count!==result.workflow_runs.length||result.total_count>1)
   return state('run_coverage_ambiguous');
  if(result.total_count===0)return state('scheduled_run_missing');
  const run=result.workflow_runs[0];
  if(!Number.isSafeInteger(run?.id)||run.id<=0||run.path!==path||run.event!=='schedule'||
   run.head_branch!=='main'||run.head_sha!==reviewedMainSha||run.run_attempt!==1||
   !inRange(timestamp(run.created_at),due,deadline)||
   !inRange(timestamp(run.run_started_at),due,deadline)||
   !inRange(timestamp(run.updated_at),due,watch)||
   run.status!=='completed'||run.conclusion!=='success')
   return state('scheduled_run_unverified');
  // A successful run can contain a skipped job. Verify exactly the expected
  // job and the actual heartbeat step completed successfully on that run.
  const jobs=await get('runs/'+run.id+'/attempts/1/jobs?per_page=10');
  if(jobs?.total_count!==1||!Array.isArray(jobs.jobs)||jobs.jobs.length!==1)
   return state('heartbeat_job_unverified');
  const job=jobs.jobs[0];
  if(job?.run_id!==run.id||job.name!=='heartbeat'||job.status!=='completed'||
   job.conclusion!=='success'||!inRange(timestamp(job.started_at),due,watch)||
   !inRange(timestamp(job.completed_at),due,watch)||!Array.isArray(job.steps))
   return state('heartbeat_job_unverified');
  const steps=job.steps.filter(s=>s.name==='Read-only independently scheduled heartbeat');
  if(steps.length!==1||steps[0].status!=='completed'||steps[0].conclusion!=='success')
   return state('heartbeat_step_unverified');
  return state('verified');
 }catch{return state('github_evidence_unavailable');}
}
