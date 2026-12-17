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
import {pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
import {sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as workspaces} from '../functions/api/workspaces.js';
import {onRequestGet as documentGet,onRequestPost as documentPost,onRequestPut as documentPut} from '../functions/api/documents.js';
import {onRequestGet as teamGet,onRequestPatch as teamPatch,onRequestDelete as teamDelete} from '../functions/api/team.js';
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
const {Miniflare}=require('miniflare');
const wrangler=join(installation,'node_modules','.bin','wrangler');
const dir=mkdtempSync(join(tmpdir(),'bc-d1-account-test-'));
let mf;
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
 const candidates=[join(state,'v3','d1'),join(state,'d1')].filter(existsSync);
 assert.equal(candidates.length,1,'Expected one local D1 persistence directory');
 mf=new Miniflare({
  modules:true,script:'export default { fetch(){ return new Response("Local test only"); } };',
  compatibilityDate:'2025-11-01',d1Databases:{DB:databaseId},d1Persist:candidates[0]
 });
 const DB=await mf.getD1Database('DB');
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
 const docPath=(w,key='customers')=>'/api/documents?'+new URLSearchParams({workspace:w,key});
 const doc=async(fn,cookie,w,method='GET',body,key,from=origin)=>fn(context(docPath(w,key),{cookie,method,body,from}));
 const pa=[{name:'Fictional A'}],pb=[{name:'Fictional B'}];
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
 await expectStatus(doc(documentPut,cookieA,wa.id,'PUT',{payload:[],revision:1}),409);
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
 await DB.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at) VALUES(?,?,'permanent','confirmed_fraud','fictional-reviewer',?)").bind('fictional-restriction',accountA,now()-1).run();
 assert.equal((await finish(await begin(),alice)).allowed,false);
 await expectStatus(session(context('/api/session',{cookie:cookieB})),200);
 assert.deepEqual((await DB.prepare('PRAGMA foreign_key_check').all()).results,[]);
 console.log('PASS: real local D1 identity state, invitation admission, account provisioning, repeat login, email collision, sessions, tenant isolation, role changes, revision conflicts, CSRF, logout, expiry, restrictions and foreign keys.');
}finally{
 if(mf)await mf.dispose();
 rmSync(dir,{recursive:true,force:true});
}
