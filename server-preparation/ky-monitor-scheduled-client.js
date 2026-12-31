// Exact, redacted invocation client for independently hosted monitor clocks.
// No provider, database or payment route is accepted. Never retries.
const target='https://businesscheckai.com/api/ky-monitor-operation';
const tokenShape=/^[a-f0-9]{64}$/;
const fail=()=>{throw Error('Monitoring requires independent operator review; do not retry this interval.');};
export async function invokeKyMonitor({action,token,fetcher=fetch}){
 if(!['scan','watch','heartbeat'].includes(action)||!tokenShape.test(token??''))return fail();
 try{
  const r=await fetcher(target,{method:'POST',redirect:'manual',cache:'no-store',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({action}),signal:AbortSignal.timeout(120000)});
  if(r.status!==200||r.redirected===true||!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')??'')||
   !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(r.headers.get('cache-control')??''))return fail();
  const b=await r.json();
  if(!b||b.paymentAllowed!==false||typeof b.state!=='string')return fail();
  const keys=Object.keys(b).sort().join(',');
  if(action==='scan'?keys!=='acknowledged,paymentAllowed,state'||b.acknowledged!==false||!['no_review_items','provider_reported_delivered'].includes(b.state):
   keys!=='paymentAllowed,state'||(action==='watch'?b.state!=='healthy':!['watch_coverage_verified','watch_coverage_reviewed'].includes(b.state)))return fail();
  return b.state;
 }catch{return fail();}
}
