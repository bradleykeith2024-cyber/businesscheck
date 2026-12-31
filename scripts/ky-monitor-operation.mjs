// Protected manual invocation only until independent schedules and escalation
// ownership are rehearsed. Exact canonical destination, no retry, no raw response.
const e=process.env,action=e.KY_MONITOR_ACTION;
if(e.GITHUB_REPOSITORY!=='bradleykeith2024-cyber/businesscheck'||e.GITHUB_REF!=='refs/heads/main'||e.GITHUB_RUN_ATTEMPT!=='1'||
 e.GITHUB_EVENT_NAME!=='workflow_dispatch'||!['scan','watch','heartbeat'].includes(action)||e.EXPECTED_COMMIT!==e.GITHUB_SHA||!(/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??''))||
 e.KY_MONITOR_INVOCATION_AUTHORIZED!=='true'||!(/^[a-f0-9]{64}$/.test(e.KY_MONITOR_INVOCATION_TOKEN??''))){
 console.error('Monitoring invocation not authorized.');process.exit(1);
}
let success=false;
try{
 const r=await fetch('https://businesscheckai.com/api/ky-monitor-operation',{
  method:'POST',redirect:'manual',cache:'no-store',headers:{Authorization:'Bearer '+e.KY_MONITOR_INVOCATION_TOKEN,'Content-Type':'application/json'},
  body:JSON.stringify({action}),signal:AbortSignal.timeout(120000)
 });
 if(r.status===200&&/application\/json/i.test(r.headers.get('content-type')??'')&&/no-store/i.test(r.headers.get('cache-control')??'')){
  const b=await r.json();
  success=b&&b.paymentAllowed===false&&((action==='watch'&&Object.keys(b).length===2&&b.state==='healthy')||
   (action==='heartbeat'&&Object.keys(b).length===2&&['watch_coverage_verified','watch_coverage_reviewed'].includes(b.state))||
   (action==='scan'&&Object.keys(b).length===3&&b.acknowledged===false&&['no_review_items','provider_reported_delivered'].includes(b.state)));
 }
}catch{}
if(!success){console.error('Monitoring requires independent operator escalation. Do not retry this interval.');process.exitCode=1;}
else console.log('Monitoring invocation verified; human acknowledgement is separate.');
