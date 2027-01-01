import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WATCH_MODULES} from '../scripts/ky-watch-artifact-proof.mjs';
import {buildDisabledWatchCandidate} from '../scripts/ky-watch-modern-candidate-plan.mjs';
import {UPLOAD_CONFIRMATION,uploadDisabledWatchOnce} from '../scripts/ky-watch-upload-only.mjs';

const account='a'.repeat(32),db='11111111-1111-1111-1111-111111111111';
const prior='22222222-2222-2222-2222-222222222222',candidate='33333333-3333-3333-3333-333333333333';
const token='fictional-token-'+ 'z'.repeat(32);
const worker='businesscheck-ky-monitor-watch-clock';
const base='/client/v4/accounts/'+account+'/workers/';
const activePath=base+'scripts/'+worker+'/deployments';
const latestPath=base+'workers/'+worker+'/versions/latest';
const settingsPath=base+'scripts/'+worker+'/settings';
const postPath=base+'workers/'+worker+'/versions?deploy=false';
function setup(t){
 const repoRoot=mkdtempSync(join(tmpdir(),'watch-upload-'));
 t.after(()=>rmSync(repoRoot,{force:true,recursive:true}));
 const git=(...args)=>execFileSync('git',['-C',repoRoot,...args],{stdio:['ignore','pipe','ignore']}).toString().trim();
 git('init','-q');git('config','user.email','fixture@example.invalid');git('config','user.name','Fixture');
 mkdirSync(join(repoRoot,'server-preparation'));
 for(const name of WATCH_MODULES)writeFileSync(join(repoRoot,'server-preparation',name),'// fictional '+name+'\n');
 git('add','.');git('commit','-qm','fixture');
 const reviewedSha=git('rev-parse','HEAD');
 const pins={repoRoot,reviewedSha,account,db,prior,confirmation:UPLOAD_CONFIRMATION,token};
 const expected=buildDisabledWatchCandidate(pins);
 const config={compatibility_date:'2026-12-05',compatibility_flags:[],bindings:expected.bindings.map(b=>b.type==='inherit'?{name:b.name,type:'secret_text'}:b)};
 const s={calls:[],active:prior,latest:prior,config:structuredClone(config),settings:structuredClone(config),postMode:'ok',afterMode:'ok'};
 const fetcher=async(url,opts)=>{
  const u=new URL(url); assert.equal(u.origin,'https://api.cloudflare.com');
  assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+token);
  const path=u.pathname+u.search;s.calls.push([opts.method,path]);
  const wrap=result=>Response.json({success:true,errors:[],result});
  if(opts.method==='POST'){
   assert.equal(path,postPath);assert.equal(opts.headers['Content-Type'],'application/json');
   const body=JSON.parse(opts.body);assert.deepEqual(body,expected);
   assert.equal(body.bindings.find(x=>x.name==='KY_CLOCK_TOKEN').version_id,prior);
   assert.equal(JSON.stringify(body).includes(token),false);
   if(s.postMode==='throw'){s.latest=candidate;throw Error('fictional timeout after submit');}
   if(s.postMode==='denied')return new Response('',{status:403});
   if(s.postMode==='malformed')return Response.json({success:true,result:{id:candidate}});
   if(s.postMode==='prior_receipt')return wrap({id:prior});
   if(s.postMode==='redirect')return {ok:true,redirected:true,json:async()=>({success:true,errors:[],result:{id:candidate}})};
   s.latest=candidate;
   if(s.afterMode==='active_candidate')s.active=candidate;
   if(s.afterMode==='latest_wrong')s.latest=prior;
   if(s.afterMode==='gate_enabled')s.config.bindings.find(x=>x.name==='KY_OUTAGE_WATCH_ENABLED').text='true';
   if(s.afterMode==='wrong_db')s.config.bindings.find(x=>x.name==='KY_OUTAGE_DB').id=prior;
   if(s.afterMode==='changed_settings')s.settings.bindings.push({name:'unexpected',type:'plain_text',text:'x'});
   return wrap({id:candidate});
  }
  assert.equal(opts.method,'GET');assert.equal(opts.body,undefined);
  if(path===activePath){
   const final=s.afterMode==='final_active_race'&&s.calls.length===8;
   return wrap({deployments:[{created_on:'2027-01-01T00:00:00Z',versions:[{version_id:final?candidate:s.active,percentage:100}]}]});
  }
  if(path===latestPath){
   if(s.afterMode==='bad_envelope'&&s.latest===candidate)return Response.json({success:true,result:{...s.config,id:s.latest}});
   return wrap({...s.config,id:s.latest});
  }
  if(path===settingsPath)return wrap(s.settings);
  assert.fail('unexpected endpoint, including any deployment or content retrieval');
 };
 return {pins,git,s,execute:overrides=>uploadDisabledWatchOnce({...pins,fetcher,...overrides})};
}
const posts=f=>f.s.calls.filter(([method])=>method==='POST');
test('one explicit non-deploying POST, exact Git bytes, independently pinned prior and metadata readback',async t=>{
 const f=setup(t);writeFileSync(join(f.pins.repoRoot,'server-preparation',WATCH_MODULES[0]),'uncommitted change');
 assert.deepEqual(await f.execute(),{verified:true,reason:'uploaded_undeployed_metadata_only',postAttempted:true,candidateId:candidate,paymentAllowed:false});
 assert.deepEqual(f.s.calls,[['GET',activePath],['GET',latestPath],['GET',settingsPath],['POST',postPath],['GET',activePath],['GET',latestPath],['GET',settingsPath],['GET',activePath]]);
 // A subsequent invocation cannot create another version now latest != prior.
 assert.equal((await f.execute()).postAttempted,false);assert.equal(posts(f).length,1);
});
test('invalid confirmation, malformed pins, missing reviewed commit or stale checked-out HEAD never make API calls',async t=>{
 for(const overrides of [{confirmation:'yes'},{prior:'latest'},{token:'short'},{account:'bad'},{db:prior.slice(1)},{reviewedSha:'0'.repeat(40)}]){
  const f=setup(t);const r=await f.execute(overrides);assert.equal(r.verified,false);assert.equal(r.postAttempted,false);assert.equal(f.s.calls.length,0);
 }
 const f=setup(t);f.git('commit','--allow-empty','-qm','new head');assert.equal((await f.execute()).reason,'reviewed_head_mismatch');assert.equal(f.s.calls.length,0);
});
test('any preflight failure prevents upload entirely',async t=>{
 for(const change of [f=>f.s.active=candidate,f=>f.s.latest=candidate,f=>f.s.config.bindings.find(x=>x.name==='KY_CLOCK_ENABLED').text='true',f=>f.s.settings.bindings.push({name:'extra',type:'plain_text',text:'x'})]){
  const f=setup(t);change(f);const r=await f.execute();assert.equal(r.reason,'prior_preflight_unverified');assert.equal(r.postAttempted,false);assert.equal(posts(f).length,0);assert.equal(r.paymentAllowed,false);
 }
});
test('ambiguous or nonconforming upload responses stop without retry or raw provider data',async t=>{
 for(const mode of ['throw','denied','malformed','prior_receipt','redirect']){
  const f=setup(t);f.s.postMode=mode;const r=await f.execute();assert.equal(r.verified,false);assert.equal(r.postAttempted,true);assert.equal(posts(f).length,1);assert.equal(f.s.calls.length,4);assert.equal(r.paymentAllowed,false);assert.equal(r.candidateId,undefined);assert.match(r.reason,/stop$/);
 }
});
test('any post-upload metadata mismatch fails closed with exactly one POST and no deploy or content-read request',async t=>{
 for(const mode of ['active_candidate','latest_wrong','gate_enabled','wrong_db','changed_settings','bad_envelope','final_active_race']){
  const f=setup(t);f.s.afterMode=mode;const r=await f.execute();assert.equal(r.reason,'uploaded_metadata_unverified_stop');assert.equal(r.postAttempted,true);assert.equal(posts(f).length,1);assert.equal(r.paymentAllowed,false);assert.equal(r.candidateId,undefined);
 }
});
