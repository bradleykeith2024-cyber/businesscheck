import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
const origins=Object.freeze(['https://businesscheck.pages.dev','https://businesscheckai.com','https://www.businesscheckai.com','https://businesscheck-staging.pages.dev']);
// The isolated acceptance branch is deployed separately; never require its
// revision to equal main. Reject unknown branches instead of silently skipping.
export function revisionOriginsForBranch(ref){
 if(ref==='refs/heads/main')return Object.freeze(origins.slice(0,3));
 if(ref==='refs/heads/sandbox/tax-acceptance')return Object.freeze([origins[3]]);
 throw Error('invalid deployment branch');
}
const path='/release-info.json';
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const assert=(ok,message)=>{if(!ok)throw Error(message);};
export async function verifyLiveRevision(origin,expected,fetcher=fetch){
 assert(origins.includes(origin)&&sha(expected),'invalid review scope');
 const request=()=>({method:'GET',credentials:'omit',cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(6000)});
 let r=await fetcher(origin+path,request());
 if(origin===origins[2]&&[301,302,307,308].includes(r.status)){
  assert(r.headers.get('location')===origins[1]+path,'unexpected canonical redirect');
  r=await fetcher(origins[1]+path,request());
 }
 assert(r.status===200,'revision response unavailable');
 assert((r.headers.get('content-type')||'').toLowerCase().includes('application/json'),'unexpected revision content type');
 assert(/(?:^|,)\s*no-store\s*(?:,|$)/i.test(r.headers.get('cache-control')||''),'revision response missing no-store');
 let j;try{j=await r.json();}catch{throw Error('revision response invalid');}
 assert(j!==null&&typeof j==='object'&&!Array.isArray(j)&&Object.keys(j).length===1&&sha(j.revision),'revision response invalid');
 assert(j.revision===expected,'deployed revision differs from expected commit');
 return true;
}
async function main(){
 const expected=process.env.GITHUB_SHA;
 assert(sha(expected),'valid expected revision is required');
 const targets=revisionOriginsForBranch(process.env.GITHUB_REF);
 const pending=new Set(targets);
 const reasons=new Map();
 const safe=new Set(['unexpected canonical redirect','revision response unavailable','unexpected revision content type','revision response missing no-store','revision response invalid','deployed revision differs from expected commit']);
 // Cloudflare and alias promotion may finish after the GitHub push event.
 // Each attempt touches only fixed public URLs, with no redirects except WWW->apex.
 for(let attempt=1;attempt<=9&&pending.size;attempt++){
  await Promise.all([...pending].map(async origin=>{
   try{await verifyLiveRevision(origin,expected);pending.delete(origin);reasons.delete(origin);console.log('PASS canonical revision '+origin);}
   catch(e){reasons.set(origin,safe.has(e?.message)?e.message:'network or timeout failure');}
  }));
  if(pending.size&&attempt<9)await sleep(10000);
 }
 for(const origin of pending)console.log('FAIL canonical revision '+origin+': '+reasons.get(origin));
 console.log('Canonical revisions: '+(targets.length-pending.size)+'/'+targets.length+' matched');
 if(pending.size)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('Revision verification unavailable');process.exitCode=1;});
