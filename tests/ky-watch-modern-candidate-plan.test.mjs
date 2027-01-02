import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WATCH_MODULES} from '../scripts/ky-watch-artifact-proof.mjs';
import {buildDisabledWatchCandidate,inspectDisabledWatch,inspectUndeployedWatchCandidate,inspectPromotedDisabledWatch} from '../scripts/ky-watch-modern-candidate-plan.mjs';

const account='a'.repeat(32),db='11111111-1111-1111-1111-111111111111';
const prior='22222222-2222-2222-2222-222222222222',candidate='33333333-3333-3333-3333-333333333333';
const token='fixture-only-'+ 'z'.repeat(32);
function setup(t){
 const repoRoot=mkdtempSync(join(tmpdir(),'watch-candidate-'));
 t.after(()=>rmSync(repoRoot,{force:true,recursive:true}));
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{stdio:['ignore','pipe','ignore']}).toString().trim();
 git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
 mkdirSync(join(repoRoot,'server-preparation'));
 for(const name of WATCH_MODULES)writeFileSync(join(repoRoot,'server-preparation',name),'// fictional '+name+'\n');
 git('add','.');git('commit','-qm','fixture');
 const reviewedSha=git('rev-parse','HEAD');
 const pins={repoRoot,reviewedSha,account,db,prior};
 const body=buildDisabledWatchCandidate(pins);
 const configuration={compatibility_date:'2026-12-05',compatibility_flags:[],
  bindings:body.bindings.map(b=>b.type==='inherit'?{name:b.name,type:'secret_text'}:b)};
 const state={calls:[],active:prior,latest:prior,latestConfig:structuredClone(configuration),settings:structuredClone(configuration),
  detail:{...structuredClone(configuration),id:candidate,main_module:body.main_module,modules:structuredClone(body.modules)},
  malformedLatest:false,failDetail:false,rollout:"2027-01-01T00:00:00Z",changeFinalActive:false,changeFinalLatest:false,split:false,ambiguous:false};
 const fetcher=async(url,opts)=>{
  assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
  assert.equal(opts.headers.Authorization,'Bearer '+token);
  const u=new URL(url);assert.equal(u.origin,'https://api.cloudflare.com');assert.match(u.pathname,/businesscheck-ky-monitor-watch-clock/);
  state.calls.push(u.pathname+u.search);
  let result;
  if(u.pathname.endsWith('/deployments')){const row={created_on:state.rollout,versions:[{version_id:state.changeFinalActive&&state.calls.length===6?prior:state.active,percentage:state.split?50:100}]};result={deployments:state.ambiguous?[row,structuredClone(row)]:[row]};}
  else if(u.pathname.endsWith('/versions/latest')){
   result={...state.latestConfig,id:state.changeFinalLatest&&state.calls.length===5?prior:state.latest};
   if(state.malformedLatest)return Response.json({success:true,result});
  }else if(u.pathname.endsWith('/settings'))result=state.settings;
  else if(u.pathname.endsWith('/versions/'+candidate)&&u.search==='?include=modules'){
   if(state.failDetail)return new Response('',{status:403});
   result=state.detail;
  }else assert.fail('unexpected endpoint');
  return Response.json({success:true,errors:[],result});
 };
 return {pins,body,state,inspect:()=>inspectDisabledWatch({...pins,token,fetcher}),
  verify:()=>inspectUndeployedWatchCandidate({...pins,candidate,token,fetcher}),
  promoted:(overrides={})=>inspectPromotedDisabledWatch({...pins,expectedPrefix:candidate.slice(0,8),expectedRollout:"2027-01-01T00:00:00Z",token,fetcher,...overrides})};
}
test('candidate payload uses exact reviewed module bytes and exact prior secret inheritance, no secret value',t=>{
 const f=setup(t);
 assert.equal(f.body.modules.length,5);
 assert.deepEqual(f.body.bindings.find(x=>x.name==='KY_CLOCK_TOKEN'),{name:'KY_CLOCK_TOKEN',type:'inherit',version_id:prior});
 assert.equal(f.body.bindings.find(x=>x.name==='KY_CLOCK_ENABLED').text,'false');
 assert.equal(f.body.bindings.find(x=>x.name==='KY_OUTAGE_WATCH_ENABLED').text,'false');
 assert.equal(JSON.stringify(f.body).includes(token),false);
 assert.equal(f.state.calls.length,0);
});
test('direct latest avoids deprecated list, requires exact prior and matching disabled settings',async t=>{
 const f=setup(t);
 assert.deepEqual(await f.inspect(),{verified:true,reason:'disabled_prior_metadata_only',paymentAllowed:false});
 assert.equal(f.state.calls.length,3);assert.match(f.state.calls[1],/\/versions\/latest$/);
});
test('invalid latest envelope, mismatched versions and changed bindings remain fail closed',async t=>{
 for(const change of [
  f=>f.state.malformedLatest=true,f=>f.state.latest=candidate,f=>f.state.active=candidate,
  f=>f.state.latestConfig.bindings.find(x=>x.name==='KY_CLOCK_ENABLED').text='true',
  f=>f.state.settings.bindings.push({name:'EXTRA',type:'plain_text',text:'anything'}),
  f=>f.state.settings.bindings.find(x=>x.name==='KY_CLOCK_TOKEN').text='unexpected'
 ]){const f=setup(t);change(f);const r=await f.inspect();assert.equal(r.verified,false);assert.equal(r.paymentAllowed,false);}
});
test('candidate must be latest, exact module bytes and isolated config, while prior remains active',async t=>{
 const f=setup(t);f.state.latest=candidate;
 assert.deepEqual(await f.verify(),{verified:true,reason:'undeployed_candidate_bytes_and_metadata_only',paymentAllowed:false});
 assert.equal(f.state.calls.length,5);assert.match(f.state.calls[2],/include=modules$/);
});
test('missing candidate, incorrect code, unexpected DB, provider denial, or already deployed candidate are rejected',async t=>{
 for(const change of [
  f=>f.state.latest=prior,f=>f.state.detail.modules[0].content_base64='YWx0ZXJlZA==',
  f=>f.state.detail.bindings.find(x=>x.name==='KY_OUTAGE_DB').id=prior,
  f=>f.state.active=candidate,f=>f.state.failDetail=true,
  f=>delete f.state.detail.modules
 ]){const f=setup(t);f.state.latest=candidate;change(f);const r=await f.verify();assert.equal(r.verified,false);assert.equal(r.paymentAllowed,false);}
});

test('owner-promoted disabled watcher resolves full UUID from exact rollout, checks six GETs and exact source bytes',async t=>{
 const f=setup(t);f.state.active=candidate;f.state.latest=candidate;
 assert.deepEqual(await f.promoted(),{verified:true,reason:'promoted_disabled_bytes_and_metadata_only',candidate,paymentAllowed:false});
 assert.equal(f.state.calls.length,6);assert.match(f.state.calls[2],/include=modules$/);
});
test('promoted proof rejects substituted rollout, wrong prefix, missing data, altered bytes, changed settings or races',async t=>{
 for(const change of [
  f=>f.state.active=prior,f=>f.state.latest=prior,f=>f.state.rollout='2027-01-01T00:00:01Z',
  f=>f.state.detail.modules[0].content_base64='YWx0ZXJlZA==',f=>f.state.failDetail=true,
  f=>f.state.malformedLatest=true,f=>f.state.settings.bindings.find(x=>x.name==='KY_OUTAGE_WATCH_ENABLED').text='true',
  f=>f.state.changeFinalActive=true,f=>f.state.changeFinalLatest=true,f=>f.state.split=true,f=>f.state.ambiguous=true
 ]){const f=setup(t);f.state.active=candidate;f.state.latest=candidate;change(f);const r=await f.promoted();assert.equal(r.verified,false);assert.equal(r.paymentAllowed,false);assert.equal(r.candidate,undefined);}
 const f=setup(t);f.state.active=candidate;f.state.latest=candidate;
 assert.equal((await f.promoted({expectedPrefix:'44444444'})).verified,false);
 assert.equal((await f.promoted({expectedRollout:'invalid'})).reason,'invalid_pins');
});
