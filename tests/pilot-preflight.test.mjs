import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotPreflight} from '../scripts/pilot-preflight.mjs';
const revision='0123456789abcdef0123456789abcdef01234567';
const base='https://businesscheck-staging.pages.dev';
const expected=new Map([
 ['/api/session',[401,{authenticated:false}]],
 ['/api/workspaces',[401,{error:'Unauthorized.'}]],
 ['/api/documents',[401,{error:'Unauthorized.'}]],
 ['/api/team-invitations',[401,{error:'Unauthorized.'}]],
 ['/api/workspace-privacy',[401,{error:'Unauthorized.'}]],
 ['/api/pilot-feedback',[401,{error:'Unauthorized.'}]],
 ['/api/payment-sandbox',[503,{error:'Sandbox billing unavailable.'}]],
 ['/api/refund-sandbox',[503,{error:'Sandbox refunds unavailable.'}]],
 ['/api/fraud-sandbox',[503,{error:'Sandbox administration unavailable.'}]],
 ['/api/reconciliation-sandbox',[503,{error:'Reconciliation unavailable.'}]],
 ['/api/staging-readiness',[503,{error:'Diagnostics unavailable.'}]]
]);
const json=(obj,status=200,headers={})=>Response.json(obj,{status,headers:{'Cache-Control':'no-store',...headers}});
function fixture(override=()=>undefined){const calls=[];return {calls,fetcher:async(url,options)=>{
 const u=new URL(url);assert.equal(u.origin,base);assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'manual');assert.equal(options.cache,'no-store');assert.equal(options.body,undefined);assert.equal(options.headers,undefined);
 calls.push(u.pathname+u.search);const custom=override(u,calls.length);if(custom!==undefined)return custom;
 if(u.pathname==='/release-info.json')return json({revision});
 const [status,body]=expected.get(u.pathname);return json(body,status);
}};}
test('preflight passes only exact reviewed revision and all reviewed anonymous checks',async()=>{
 const {calls,fetcher}=fixture();const r=await pilotPreflight(revision,fetcher);
 assert.equal(r.passed,true);assert.equal(r.results.length,16);assert.equal(calls[0],'/release-info.json');assert.equal(calls.at(-1),'/release-info.json');
 assert.equal(calls.filter(s=>s.startsWith('/api/pilot-feedback')).length,2);
 assert.deepEqual(calls.filter(s=>s.startsWith('/api/team-invitations')),['/api/team-invitations','/api/team-invitations?workspace=pilot-preflight-no-workspace']);
 assert.deepEqual(calls.filter(s=>s.startsWith('/api/refund-sandbox')),['/api/refund-sandbox','/api/refund-sandbox?admin=true&reserve=true']);
 assert.equal(new Set(r.results.map(r=>r.label)).size,16);
 assert.equal(calls.some(s=>s.includes('summary=true')),true);assert.equal(calls.some(s=>s.includes('key=customers')&&s.includes('pilot-preflight-no-workspace')),true);
});
test('wrong revision or unexpected redirect stops before protected API probes',async()=>{
 for(const response of [json({revision:'0'.repeat(40)}),new Response(null,{status:302,headers:{location:'https://example.test/private'}})]){
  const {calls,fetcher}=fixture(()=>response);const r=await pilotPreflight(revision,fetcher);
  assert.equal(r.passed,false);assert.deepEqual(calls,['/release-info.json']);
 }
});
test('extra keys, enabled services, caching, invalid JSON and oversized responses fail without leaking data',async()=>{
 const scenarios=[
  ['/api/session',()=>json({authenticated:false,records:['PRIVATE-MARKER']},401)],
  ['/api/workspaces',()=>json({workspaces:[]},200)],
  ['/api/payment-sandbox',()=>json({error:'Unauthorized.'},401)],
  ['/api/pilot-feedback',()=>json({error:'Unauthorized.'},401,{'Cache-Control':'public'})],
  ['/api/workspace-privacy',()=>new Response('PRIVATE-MARKER',{status:401,headers:{'content-type':'application/json','cache-control':'no-store'}})],
  ['/api/documents',()=>json({error:'A'.repeat(9000)+'PRIVATE-MARKER'},401)],
  ['/api/staging-readiness',()=>{throw Error('PRIVATE-MARKER');}],
 ];
 for(const [path,make] of scenarios){const {fetcher}=fixture(u=>u.pathname===path?make():undefined);const r=await pilotPreflight(revision,fetcher);assert.equal(r.passed,false,path);assert.equal(JSON.stringify(r).includes('PRIVATE-MARKER'),false);}
});
test('revision change during probe fails and input cannot redirect to arbitrary site',async()=>{
 const {calls,fetcher}=fixture((u,n)=>u.pathname==='/release-info.json'&&n>1?json({revision:'a'.repeat(40)}):undefined);
 assert.equal((await pilotPreflight(revision,fetcher)).passed,false);
 const n=calls.length;await assert.rejects(pilotPreflight('https://example.test',fetcher),/40-character/);assert.equal(calls.length,n);
});

test('invitation and refund reserve variants independently reject unsafe responses',async()=>{
 for(const [path,body,status,label] of [
  ['/api/team-invitations',{invitations:[{email:'PRIVATE-MARKER'}]},200,'/api/team-invitations (incoming)'],
  ['/api/team-invitations?workspace=pilot-preflight-no-workspace',{invitations:[]},200,'/api/team-invitations (owner list)'],
  ['/api/refund-sandbox?admin=true&reserve=true',{error:'Unauthorized.'},401,'/api/refund-sandbox (reserve)'],
  ['/api/refund-sandbox?admin=true&reserve=true',{testMode:true,reserve:'PRIVATE-MARKER'},200,'/api/refund-sandbox (reserve)']
 ]){
  const {fetcher}=fixture(u=>u.pathname+u.search===path?json(body,status):undefined);
  const result=await pilotPreflight(revision,fetcher);
  assert.equal(result.passed,false);
  assert.deepEqual(result.results.filter(r=>!r.passed),[{label,passed:false,reason:'unexpected HTTP status'}]);
  assert.equal(JSON.stringify(result).includes('PRIVATE-MARKER'),false);
 }
});
test('unexpected response is cancelled without retaining or reporting body',async()=>{
 let cancelled=false;
 const response=new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 const {fetcher}=fixture(u=>u.pathname==='/api/session'?response:undefined);
 const result=await pilotPreflight(revision,fetcher);
 assert.equal(result.passed,false);
 assert.equal(cancelled,true);
});
