// Real D1 binding integration test in disposable local workerd state.
// This script is not a deployment entry point and never contacts an identity provider.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {onRequestGet as login} from '../functions/api/login.js';
import {finishAuthorization} from '../server-preparation/oidc-callback.js';
import {verifiedPublicAdmission,publicLoginRate} from '../server-preparation/public-registration.js';
import {completeVerifiedLogin} from '../server-preparation/verified-login.js';
import {pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as workspaces} from '../functions/api/workspaces.js';
import {onRequestGet as documentGet,onRequestPost as documentPost,onRequestPut as documentPut} from '../functions/api/documents.js';
import {onRequestGet as teamGet,onRequestPatch as teamPatch,onRequestDelete as teamDelete} from '../functions/api/team.js';
import {onRequestGet as privacyGet,onRequestPost as privacyPost} from '../functions/api/workspace-privacy.js';
import {onRequestPost as chat} from '../functions/api/chat.js';
import {takeRateSlot} from '../server-preparation/rate-limit.js';
import {exerciseBillingConfirmation} from './d1-billing-confirmation.mjs';
import {onRequestPost as logout} from '../functions/api/logout.js';

const origin='https://fictional-businesscheck.example.test';
const redirect=origin+'/api/auth-callback';
const issuer='https://fictional-identity.example.test';
const alice={issuer,subject:'fictional-alice',email:'alice@example.test',emailVerified:true};
const bob={issuer,subject:'fictional-bob',email:'bob@example.test',emailVerified:true};
const databaseId='00000000-0000-4000-8000-000000000002';
const source=fileURLToPath(new URL('../database/',import.meta.url));
const files=readdirSync(source).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
assert.ok(files.length>=31);
const installation=process.env.D1_TOOL_ROOT;
assert.ok(installation&&isAbsolute(installation),'Provide the absolute directory containing pinned Wrangler');
const require=createRequire(join(installation,'node_modules','wrangler','package.json'));
const {getPlatformProxy}=require('wrangler');
const wrangler=join(installation,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-d1-account-test-'));
let platform;
const cookiePair=value=>value.split(';',1)[0];

try{
 // Apply reviewed SQL through Wrangler's bookkeeping mechanism, strictly local.
 mkdirSync(join(dir,'database'));
 for(const f of files)copyFileSync(join(source,f),join(dir,'database',f));
 const config=join(dir,'wrangler.json');
 const state=join(dir,'state');
 writeFileSync(config,JSON.stringify({
  name:'businesscheck-disposable-identity-test',
  compatibility_date:'2025-11-01',
  d1_databases:[{binding:'DB',database_name:'fictional-local-only',database_id:databaseId,migrations_dir:'database'}]
 }));
 const cliEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CLOUDFLARE_|CF_)/i.test(name)));
 Object.assign(cliEnv,{CI:'true',CLOUDFLARE_SEND_METRICS:'false'});
 execFileSync(wrangler,['d1','migrations','apply','DB','--local','--config',config,'--persist-to',state],{
  cwd:dir,env:cliEnv,encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:180000
 });
 // Wrangler v4 places D1 data in its versioned state directory. Use the actual
 // disposable migration state, not a second schema or an account database.
 const persistenceRoot=join(state,'v3');
 assert.ok(existsSync(join(persistenceRoot,'d1')),'Expected Wrangler local D1 persistence directory');
 platform=await getPlatformProxy({configPath:config,persist:{path:persistenceRoot},remoteBindings:false});
 const DB=platform.env.DB;
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',OIDC_CLIENT_ID:'fictional-client',OIDC_AUTHORIZATION_ENDPOINT:issuer+'/authorize',OIDC_REDIRECT_URI:redirect,CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:JSON.stringify([alice.email,bob.email])};
 const now=()=>Math.floor(Date.now()/1000);
 const count=async(table)=>(await DB.prepare('SELECT COUNT(*) AS total FROM '+table).first()).total;
 const req=(path,{cookie,method='GET',body,from=origin}={})=>new Request(origin+path,{
  method,headers:{Origin:from,...(cookie?{Cookie:cookie}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})
 });
 const context=(path,options)=>({request:req(path,options),env});
 const expectStatus=async(p,status)=>{const response=await p;assert.equal(response.status,status);return response;};
 assert.equal(await count('accounts'),0);
 assert.equal(await count('workspaces'),0);
 assert.equal(await count('d1_migrations'),files.length);

 // Real local D1, fixed fictional time: concurrent reservations must share
 // one cap. Separate accounts, purposes and windows must not consume it.
 const scope='ai:fictional-rate-fixture',fixed=120;
 const slots=await Promise.all(Array.from({length:12},()=>takeRateSlot(DB,scope,fixed,60,3)));
 assert.equal(slots.filter(slot=>slot.allowed).length,3);
 assert.ok(slots.every(slot=>slot.retryAfter===60));
 assert.equal((await DB.prepare('SELECT requests FROM request_windows WHERE scope=? AND window_start=?').bind(scope,fixed).first()).requests,3);
 assert.deepEqual(await takeRateSlot(DB,scope,179,60,3),{allowed:false,retryAfter:1});
 assert.deepEqual(await takeRateSlot(DB,'workspace-export:fictional-rate-fixture',179,60,3),{allowed:true,retryAfter:1});
 assert.deepEqual(await takeRateSlot(DB,'ai:fictional-other-fixture',179,60,3),{allowed:true,retryAfter:1});
 assert.deepEqual(await takeRateSlot(DB,scope,180,60,3),{allowed:true,retryAfter:60});
 console.log('PASS: real D1 rate limit caps concurrent reservations and isolates scopes and windows');


 // Disabled or forged sessions cannot enter a customer workspace.
 await expectStatus(login({request:req('/api/login'),env:{DB}}),503);
 await expectStatus(session({request:req('/api/session'),env:{DB}}),503);
 await expectStatus(session(context('/api/session')),401);
 await expectStatus(workspaces(context('/api/workspaces',{cookie:'__Host-bc_session='+'a'.repeat(64)})),401);
 await expectStatus(documentGet(context('/api/documents?workspace=fake&key=customers')),401);

 async function begin(){
  const response=await expectStatus(login(context('/api/login')),302);
  const cookie=response.headers.get('set-cookie');
  assert.ok(cookie.includes('Secure')&&cookie.includes('HttpOnly')&&cookie.includes('SameSite=Lax'));
  const authorization=new URL(response.headers.get('location'));
  assert.equal(authorization.origin,issuer);
  assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
  assert.equal(authorization.searchParams.get('redirect_uri'),redirect);
  const state=authorization.searchParams.get('state');
  assert.match(state,/^[a-f0-9]{64}$/);
  return {cookie:cookiePair(cookie),state,nonce:authorization.searchParams.get('nonce')};
 }
 function finish(transaction,identity,options={}){
  const url=new URL(redirect);
  url.searchParams.set('code','fictional-provider-code');
  url.searchParams.set('state',transaction.state);
  const request=new Request(url,{headers:{Cookie:options.cookie??transaction.cookie}});
  return finishAuthorization({db:DB,request,now:options.time??now(),exchangeVerifiedIdentity:async({code,nonce,verifier,state})=>{
   // Deliberate local test double at the verified-identity boundary; no JWT or real provider.
   assert.equal(code,'fictional-provider-code');
   assert.equal(nonce,transaction.nonce);
   assert.equal(state,transaction.state);
   assert.match(verifier,/^[a-f0-9]{64}$/);
   if(!pilotAllowsIdentity(identity,env))throw Error('Pilot admission denied');
   return identity;
  }});
 }
 // State is tied to a browser and single-use; invite admission is fail closed.
 const first=await begin();
 assert.equal(await finish(first,alice,{cookie:'__Host-bc_login='+'b'.repeat(64)}),null);
 const a=await finish(first,alice);
 assert.ok(a.allowed&&a.created);
 assert.equal(await finish(first,alice),null);
 const cookieA=cookiePair(a.cookie);
 assert.ok(a.cookie.includes('Secure')&&a.cookie.includes('HttpOnly')&&a.cookie.includes('SameSite=Lax'));
 const token=cookieA.split('=')[1];
 assert.ok(await DB.prepare('SELECT account_id FROM account_sessions WHERE token_hash=?').bind(await sessionHash(token)).first());
 assert.equal(await DB.prepare('SELECT account_id FROM account_sessions WHERE token_hash=?').bind(token).first(),null);
 for(const identity of [{...bob,emailVerified:false},{...bob,email:'not-invited@example.test'}]){
  await assert.rejects(finish(await begin(),identity),/Pilot admission denied/);
 }
 const expired=await begin();
 assert.equal(await finish(expired,bob,{time:now()+601}),null);
 assert.equal(await count('accounts'),1);
 assert.equal(await count('workspaces'),1);
 // Same issuer/subject signs in without duplicate workspace; distinct subject
 // with same verified email must fail rather than take over the original account.
 const repeat=await finish(await begin(),alice);
 assert.ok(repeat.allowed&&!repeat.created);
 assert.equal(await count('accounts'),1);
 assert.equal(await count('workspaces'),1);
 await assert.rejects(finish(await begin(),{...alice,subject:'different-subject'}));
 assert.equal(await count('accounts'),1);
 const b=await finish(await begin(),bob);
 assert.ok(b.created&&b.allowed);
 const cookieB=cookiePair(b.cookie);
 assert.equal(await count('accounts'),2);
 assert.equal(await count('workspaces'),2);

 const list=async cookie=>(await(await expectStatus(workspaces(context('/api/workspaces',{cookie})),200)).json()).workspaces;
 const [wa]=await list(cookieA),[wb]=await list(cookieB);
 assert.equal(wa.role,'owner');assert.equal(wb.role,'owner');assert.notEqual(wa.id,wb.id);
 assert.equal((await list(cookieA)).length,1);assert.equal((await list(cookieB)).length,1);
 // Customer AI must reserve exactly once before calling the model, including
 // D1's trigger-inclusive change count. No real provider or customer data.
 let aiCalls=0;
 const aiEnv={...env,CUSTOMER_AI_ENABLED:'true',CUSTOMER_AI_POLICY:JSON.stringify({
  aiCostMicros:10,searchCostMicros:20,platformCeiling:10,requestsPerMinute:10,
  plans:{free:{ai:1,search:0,costMicros:10}}
 }),AI:{run:async()=>{aiCalls++;return {response:'Synthetic response'};}}};
 const ask=(cookie,workspace,from=origin)=>chat({env:aiEnv,request:req('/api/chat',{
  cookie,method:'POST',from,body:{message:'Synthetic question',workspace,webSearch:false}
 })});
 await expectStatus(ask(undefined,wa.id),401);
 await expectStatus(ask(cookieA,wb.id),403);
 await expectStatus(ask(cookieA,wa.id,'https://wrong.example.test'),403);
 assert.equal(aiCalls,0);
 assert.equal(await count('guarded_requests'),0);
 const aiResponse=await expectStatus(ask(cookieA,wa.id),200);
 assert.equal((await aiResponse.json()).response,'Synthetic response');
 assert.equal(aiResponse.headers.get('Cache-Control'),'no-store');
 await expectStatus(ask(cookieA,wa.id),429);
 await expectStatus(ask(cookieB,wb.id),429);
 assert.equal(aiCalls,1);
 assert.equal(await count('guarded_requests'),1);
 assert.equal(await count('usage_periods'),1);
 assert.equal((await DB.prepare('SELECT reserved_cost_micros FROM platform_usage').first()).reserved_cost_micros,10);
 console.log('PASS: customer AI reserves spending in real local D1, allows authorized requests and denies excess or unauthorized requests.');
 const docPath=(w,key='customers')=>'/api/documents?'+new URLSearchParams({workspace:w,key});
 const doc=async(fn,cookie,w,method='GET',body,key,from=origin)=>fn(context(docPath(w,key),{cookie,method,body,from}));
 const pa={records:[{id:'fixture-a',name:'Fictional A'}]},pb={records:[{id:'fixture-b',name:'Fictional B'}]};
 await expectStatus(doc(documentPost,cookieA,wa.id,'POST',{payload:pa,revision:0}),201);
 await expectStatus(doc(documentPost,cookieB,wb.id,'POST',{payload:pb,revision:0}),201);
 await expectStatus(doc(documentGet,cookieA,wb.id),404);
 await expectStatus(doc(documentGet,cookieB,wa.id),404);
 await expectStatus(doc(documentPut,cookieA,wb.id,'PUT',{payload:pa,revision:1}),409);
 await expectStatus(doc(documentPost,cookieB,wa.id,'POST',{payload:{},revision:0},'jobs'),409);
 const own=await expectStatus(doc(documentGet,cookieA,wa.id),200);
 assert.equal(own.headers.get('Cache-Control'),'no-store');
 assert.deepEqual((await own.json()).payload,pa);
 assert.deepEqual((await(await doc(documentGet,cookieB,wb.id)).json()).payload,pb);
 await expectStatus(doc(documentPut,cookieA,wa.id,'PUT',{payload:[],revision:1},'customers','https://wrong.example.test'),403);
 await expectStatus(doc(documentPut,cookieA,wa.id,'PUT',{payload:pa,revision:1}),200);
 await expectStatus(doc(documentPut,cookieA,wa.id,'PUT',{payload:{records:[]},revision:1}),409);
 await expectStatus(doc(documentPut,cookieA,wa.id,'PUT',{payload:{records:[null]},revision:2}),400);
 assert.deepEqual(await (await doc(documentGet,cookieA,wa.id)).json(),{payload:pa,revision:2});
 // A member is still barred from sensitive documents and team access. An
 // authorized owner may grant admin, downgrade, and remove, with immediate effect.
 const accountB=(await DB.prepare('SELECT id FROM accounts WHERE email=?').bind(bob.email).first()).id;
 await DB.prepare("INSERT INTO memberships(workspace_id,account_id,role) VALUES(?,?,'member')").bind(wa.id,accountB).run();
 const teamPath=(workspace,args={})=>'/api/team?'+new URLSearchParams({workspace,...args});
 await expectStatus(teamGet(context(teamPath(wa.id),{cookie:cookieB})),404);
 await expectStatus(doc(documentGet,cookieB,wa.id),404);
 const change=(cookie,expectedRole,role)=>teamPatch(context(teamPath(wa.id,{account:accountB,expectedRole,role}),{cookie,method:'PATCH'}));
 await expectStatus(change(cookieA,'member','admin'),200);
 await expectStatus(doc(documentGet,cookieB,wa.id),200);
 await expectStatus(change(cookieA,'member','admin'),409);
 await expectStatus(change(cookieA,'admin','member'),200);
 await expectStatus(doc(documentGet,cookieB,wa.id),404);
 await expectStatus(teamDelete(context(teamPath(wa.id,{account:accountB,expectedRole:'member'}),{cookie:cookieA,method:'DELETE'})),200);
 assert.equal((await list(cookieB)).length,1);
 // Workspace privacy requests are explicitly gated, owner-only and workspace-scoped.
 const privacyPath=w=>'/api/workspace-privacy?'+new URLSearchParams({workspace:w});
 await expectStatus(privacyGet(context(privacyPath(wa.id),{cookie:cookieA})),503);
 env.WORKSPACE_PRIVACY_ENABLED='true'; // local disposable test only
 const sendPrivacy=(w,cookie,body,from=origin)=>privacyPost(context(privacyPath(w),{cookie,method:'POST',body,from}));
 const exportSection=(w,cookie,section)=>sendPrivacy(w,cookie,{action:'export',section});
 await expectStatus(privacyGet(context(privacyPath(wa.id))),401);
 await expectStatus(privacyGet(context(privacyPath(wa.id),{cookie:cookieB})),404);
 await expectStatus(exportSection(wa.id,cookieB,'documents'),404);
 await expectStatus(sendPrivacy(wa.id,cookieA,{action:'export',section:'documents'},'https://wrong.example.test'),403);
 await expectStatus(exportSection(wa.id,cookieA,'account_sessions'),400);
 // Check all allowlisted SQL against the real schema, not a mock.
 for(const section of ['documents','jobs','leads','bookings','signatures','team','billing','document:customers']){
  const response=await expectStatus(exportSection(wa.id,cookieA,section),200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.match(response.headers.get('Content-Disposition'),/attachment/);
  const bundle=await response.json();
  assert.equal(bundle.workspace.id,wa.id);
  assert.equal(bundle.section,section);
  const json=JSON.stringify(bundle);
  assert.ok(!json.includes('fictional-bob')&&!json.includes('Fictional B')&&!json.includes('token_hash'));
  if(section==='documents'||section==='document:customers')assert.deepEqual(bundle.data.documents.find(x=>x.document_key==='customers').payload,pa);
 }
 // An admin may work in the workspace but cannot export or request its deletion.
 await DB.prepare("INSERT INTO memberships(workspace_id,account_id,role) VALUES(?,?,'admin')").bind(wa.id,accountB).run();
 await expectStatus(exportSection(wa.id,cookieB,'jobs'),404);
 await expectStatus(sendPrivacy(wa.id,cookieB,{action:'request_deletion',confirmation:'REQUEST WORKSPACE DELETION'}),404);
 await DB.prepare("DELETE FROM memberships WHERE workspace_id=? AND account_id=?").bind(wa.id,accountB).run();
 // Request creation, idempotency, cancellation and scope. Nothing may be erased by requesting deletion.
 const deletion={action:'request_deletion',confirmation:'REQUEST WORKSPACE DELETION'};
 await expectStatus(sendPrivacy(wa.id,cookieA,{action:'request_deletion',confirmation:'yes'}),400);
 await expectStatus(sendPrivacy(wa.id,cookieA,deletion,'https://wrong.example.test'),403);
 assert.equal(await count('workspace_deletion_requests'),0);
 const created=await(await expectStatus(sendPrivacy(wa.id,cookieA,deletion),201)).json();
 assert.equal(created.deletionPerformed,false);assert.ok(created.pending.id);
 const repeated=await(await expectStatus(sendPrivacy(wa.id,cookieA,deletion),200)).json();
 assert.equal(repeated.pending.id,created.pending.id);
 assert.equal(await count('workspace_deletion_requests'),1);
 assert.equal(await count('workspaces'),2);
 assert.deepEqual((await(await doc(documentGet,cookieA,wa.id)).json()).payload,pa);
 await expectStatus(sendPrivacy(wb.id,cookieB,{action:'cancel_deletion',requestId:created.pending.id}),409);
 const original=await(await expectStatus(privacyGet(context(privacyPath(wa.id),{cookie:cookieA})),200)).json();
 assert.equal(original.pending.id,created.pending.id);
 await expectStatus(sendPrivacy(wa.id,cookieA,{action:'cancel_deletion',requestId:created.pending.id}),200);
 const cleared=await(await expectStatus(privacyGet(context(privacyPath(wa.id),{cookie:cookieA})),200)).json();
 assert.equal(cleared.pending,null);
 const second=await(await expectStatus(sendPrivacy(wa.id,cookieA,deletion),201)).json();
 assert.notEqual(second.pending.id,created.pending.id);
 await expectStatus(sendPrivacy(wa.id,cookieA,{action:'cancel_deletion',requestId:created.pending.id}),409);
 assert.equal(await count('workspace_deletion_requests'),2);
 // Cap self-service records without pretending truncated exports are complete.
 const bulk=Array.from({length:251},(_,i)=>DB.prepare("INSERT INTO scheduled_jobs(id,workspace_id,title,scheduled_date,created_at,updated_at) VALUES(?,?,?,?,?,?)").bind('fictional-job-'+i,wb.id,'Fictional job','2030-01-01',now(),now()));
 for(let i=0;i<bulk.length;i+=50)await DB.batch(bulk.slice(i,i+50));
 await expectStatus(exportSection(wb.id,cookieB,'jobs'),413);
 console.log('PASS: owner-only workspace export, real SQL, cross-workspace and admin denial, secret exclusion, origin, export size cap, deletion request idempotency and cancellation without deleting customer data.');
 // Real D1 revocation and expiry affect subsequent requests immediately. One
 // customer's logout or ban must not revoke the other customer's session.
 await expectStatus(session(context('/api/session',{cookie:cookieA})),200);
 await expectStatus(logout(context('/api/logout',{cookie:cookieA,method:'POST',from:'https://wrong.example.test'})),403);
 const signedOut=await expectStatus(logout(context('/api/logout',{cookie:cookieA,method:'POST'})),200);
 assert.ok(signedOut.headers.get('set-cookie').includes('Max-Age=0'));
 await expectStatus(session(context('/api/session',{cookie:cookieA})),401);
 await expectStatus(session(context('/api/session',{cookie:cookieB})),200);
 const repeatHash=await sessionHash(cookiePair(repeat.cookie).split('=')[1]);
 await DB.prepare('UPDATE account_sessions SET created_at=?,expires_at=? WHERE token_hash=?').bind(now()-60,now()-1,repeatHash).run();
 await expectStatus(session(context('/api/session',{cookie:cookiePair(repeat.cookie)})),401);
 const accountA=(await DB.prepare('SELECT id FROM accounts WHERE email=?').bind(alice.email).first()).id;
 // Pilot withdrawal: two independent active sessions must be revoked without
 // deleting the account, workspace, or another participant's sessions.
 const withdrawalCookies=[cookiePair((await finish(await begin(),alice)).cookie),cookiePair((await finish(await begin(),alice)).cookie)];
 for(const cookie of withdrawalCookies)await expectStatus(session(context('/api/session',{cookie})),200);
 env.CUSTOMER_PILOT_EMAILS=JSON.stringify([bob.email]);
 await assert.rejects(finish(await begin(),alice),/Pilot admission denied/);
 // Changing admission alone is not session revocation.
 for(const cookie of withdrawalCookies)await expectStatus(session(context('/api/session',{cookie})),200);
 const withdrawalTime=now();
 const withdrawal=await DB.prepare('UPDATE account_sessions SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL AND expires_at>?').bind(withdrawalTime,accountA,withdrawalTime).run();
 assert.equal(withdrawal.success,true);assert.equal(withdrawal.meta.changes,2);
 for(const cookie of withdrawalCookies){
  await expectStatus(session(context('/api/session',{cookie})),401);
  await expectStatus(workspaces(context('/api/workspaces',{cookie})),401);
  await expectStatus(doc(documentGet,cookie,wa.id),401);
 }
 await expectStatus(session(context('/api/session',{cookie:cookieB})),200);
 assert.equal(await count('accounts'),2);assert.equal(await count('workspaces'),2);
 assert.deepEqual((await(await doc(documentGet,cookieB,wb.id)).json()).payload,pb);
 // Readmission is independent of the revoked cookies; the next restriction test
 // requires a fresh eligible login. Revoked cookies must stay invalid.
 env.CUSTOMER_PILOT_EMAILS=JSON.stringify([alice.email,bob.email]);
 for(const cookie of withdrawalCookies)await expectStatus(session(context('/api/session',{cookie})),401);
 const readmitted=await finish(await begin(),alice);
 assert.ok(readmitted.allowed&&!readmitted.created);
 await expectStatus(session(context('/api/session',{cookie:cookiePair(readmitted.cookie)})),200);
 assert.deepEqual((await(await doc(documentGet,cookiePair(readmitted.cookie),wa.id)).json()).payload,pa);
 console.log('PASS: pilot withdrawal blocks fresh sign-in and revokes all selected active sessions without removing workspace data or affecting the other test account.');

 await DB.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at) VALUES(?,?,'permanent','confirmed_fraud','fictional-reviewer',?)").bind('fictional-restriction',accountA,now()-1).run();
 assert.equal((await finish(await begin(),alice)).allowed,false);
 await expectStatus(session(context('/api/session',{cookie:cookieB})),200);
 assert.deepEqual((await DB.prepare('PRAGMA foreign_key_check').all()).results,[]);
 console.log('PASS: real local D1 identity state, invitation admission, account provisioning, repeat login, email collision, sessions, tenant isolation, role changes, revision conflicts, CSRF, logout, expiry, restrictions and foreign keys.');
 await exerciseBillingConfirmation(DB);
 // Commercial registration exercises the same verified identity boundary against
 // migrated disposable D1. No live Google exchange or customer records.
 const publicOrigin='https://businesscheckai.com';
 const publicRequest=new Request(publicOrigin+'/api/auth-callback');
 const publicEnv={DB,PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',PUBLIC_REGISTRATION_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',OIDC_REDIRECT_URI:publicOrigin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture',OIDC_CLIENT_SECRET:'fixture',REGISTRATION_RATE_SECRET:'fictional-secret-for-integration-testing'};
 const firstPublic={issuer:publicEnv.OIDC_ISSUER,subject:'public-fixture-a',email:'public-fixture-a@example.test',emailVerified:true};
 const secondPublic={...firstPublic,subject:'public-fixture-b',email:'public-fixture-b@example.test'};
 const before=await count('accounts');
 assert.equal(await verifiedPublicAdmission(firstPublic,{...publicEnv,PUBLIC_REGISTRATION_ENABLED:'false'},publicRequest,now()),false);
 assert.equal(await count('accounts'),before);
 // Sandbox billing inserted its isolation marker. It must deny public admission.
 assert.equal(await verifiedPublicAdmission(firstPublic,publicEnv,publicRequest,now()),false);
 await DB.prepare('DELETE FROM payment_sandbox_environment').run(); // disposable fixture only
 assert.equal(await verifiedPublicAdmission(firstPublic,publicEnv,publicRequest,now()),true);
 const publicA=await completeVerifiedLogin(DB,firstPublic,now());assert.ok(publicA.allowed&&publicA.created);
 assert.equal(await verifiedPublicAdmission(firstPublic,{...publicEnv,PUBLIC_REGISTRATION_ENABLED:'false'},publicRequest,now()),true);
 assert.equal((await completeVerifiedLogin(DB,firstPublic,now())).created,false);
 assert.equal(await verifiedPublicAdmission(secondPublic,publicEnv,publicRequest,now()),true);
 const publicB=await completeVerifiedLogin(DB,secondPublic,now());assert.ok(publicB.allowed&&publicB.created);
 const [ownedA]=await list(cookiePair(publicA.cookie)),[ownedB]=await list(cookiePair(publicB.cookie));
 assert.equal(ownedA.role,'owner');assert.equal(ownedB.role,'owner');assert.notEqual(ownedA.id,ownedB.id);
 await expectStatus(documentGet(context('/api/documents?workspace='+ownedB.id+'&key=customers',{cookie:cookiePair(publicA.cookie)})),404);
 assert.equal(await count('accounts'),before+2);
 const edge=new Request(publicOrigin+'/api/login',{headers:{'CF-Connecting-IP':'192.0.2.10'}});
 const publicSlots=await Promise.all(Array.from({length:31},()=>publicLoginRate(publicEnv,edge,1200)));
 assert.equal(publicSlots.filter(slot=>slot.allowed).length,30);
 console.log('PASS: public verified registration, repeat login during signup pause, independent workspaces, cross-workspace denial, and edge rate limits.');
}finally{
 if(platform)await platform.dispose();
 rmSync(dir,{recursive:true,force:true});
}
