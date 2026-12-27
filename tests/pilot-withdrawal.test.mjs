import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {beginAuthorization} from '../server-preparation/oidc-flow.js';
import {storeLoginState} from '../server-preparation/oidc-state.js';
import {finishAuthorization} from '../server-preparation/oidc-callback.js';
import {verifiedPilotAdmission} from '../server-preparation/pilot-admission.js';
import {issueSession,revokeSession,readSessionToken,sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as workspaces} from '../functions/api/workspaces.js';
import {onRequestGet as getDocument,onRequestPut as putDocument} from '../functions/api/documents.js';
import {onRequestGet as feedback,onRequestPost as postFeedback} from '../functions/api/pilot-feedback.js';
import {onRequestGet as privacy,onRequestPost as postPrivacy} from '../functions/api/workspace-privacy.js';

// This is a synthetic Request target only: no network calls are made.
const origin='https://businesscheck-staging.pages.dev',issuer='https://id.example.test';
const identities={
 a:{issuer,subject:'pilot-a',email:'owner-a@example.test',emailVerified:true},
 b:{issuer,subject:'pilot-b',email:'owner-b@example.test',emailVerified:true}
};
function fixture(t,mode){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const result=(query,args)=>/^SELECT\s/i.test(query)?{success:true,results:sql.prepare(query).all(...args)}:({success:true,meta:{changes:Number(sql.prepare(query).run(...args).changes)}});
 const DB={prepare(query){return {bind(...args){return {query,args,
  first:async()=>sql.prepare(query).get(...args)??null,
  all:async()=>({success:true,results:sql.prepare(query).all(...args)}),
  run:async()=>result(query,args)};}};},
  async batch(items){
   sql.exec('BEGIN');
   try{const results=items.map(({query,args})=>result(query,args));sql.exec('COMMIT');return results;}
   catch(e){sql.exec('ROLLBACK');throw e;}
  }
 };
 const now=Math.floor(Date.now()/1000);
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',PILOT_FEEDBACK_ENABLED:'true',
  OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["fictional-admin"]',
  PAYMENT_SANDBOX_ORIGIN:origin,OIDC_REDIRECT_URI:origin+'/api/auth-callback'};
 function setInvited(invited){
  env.CUSTOMER_PILOT_EMAILS=JSON.stringify(mode==='external'||!invited?[identities.b.email]:[identities.a.email,identities.b.email]);
  env.CUSTOMER_EXTERNAL_PILOT_EMAILS=JSON.stringify(mode==='external'&&invited?[identities.a.email]:[]);
 }
 if(mode==='external'){
  sql.prepare("INSERT INTO payment_sandbox_environment(id,origin,purpose) VALUES(1,?,'isolated_test_only')").run(origin);
  env.CUSTOMER_EXTERNAL_PILOT_ENABLED='true';
 }
 setInvited(true);
 // Same admission predicate and state-consuming callback used by the real
 // provider adapter, but the verified identity exchange is strictly fictional.
 async function login(identity){
  const redirectUri=origin+'/api/auth-callback';
  const flow=await beginAuthorization({authorizationEndpoint:issuer+'/authorize',clientId:'fictional',redirectUri});
  const browserToken=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
  await storeLoginState(DB,flow,browserToken,now);
  const request=new Request(redirectUri+'?'+new URLSearchParams({state:flow.state,code:'fictional-code'}),{headers:{Cookie:'__Host-bc_login='+browserToken}});
  return finishAuthorization({db:DB,request,now,exchangeVerifiedIdentity:async args=>{
   assert.equal(args.state,flow.state);assert.equal(args.nonce,flow.nonce);assert.equal(args.verifier,flow.verifier);
   if(!await verifiedPilotAdmission(identity,env,request))throw Error('Pilot admission denied');
   return identity;
  }});
 }
 const cookie=result=>result.cookie.split(';')[0];
 const call=(handler,path,c,method='GET',body)=>handler({request:new Request(origin+path,{method,headers:{Cookie:c,Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env});
 const getWorkspaces=c=>call(workspaces,'/api/workspaces',c);
 const documentPath=workspace=>'/api/documents?'+new URLSearchParams({workspace,key:'customers'});
 return {sql,DB,now,env,login,cookie,call,getWorkspaces,documentPath,setInvited};
}

for(const mode of ['internal','external'])test('withdrawing and re-inviting a fictional '+mode+' pilot owner revokes old sessions without affecting another business',async t=>{
 const {sql,DB,now,env,login,cookie,call,getWorkspaces,documentPath,setInvited}=fixture(t,mode);
 const first=await login(identities.a),second=await login(identities.a),other=await login(identities.b);
 assert.equal(first.created,true);assert.equal(second.created,false);assert.equal(other.created,true);
 const a1=cookie(first),a2=cookie(second),b=cookie(other);
 const accountA=sql.prepare('SELECT account_id FROM account_identities WHERE issuer=? AND subject=?').get(issuer,identities.a.subject).account_id;
 const accountB=sql.prepare('SELECT account_id FROM account_identities WHERE issuer=? AND subject=?').get(issuer,identities.b.subject).account_id;
 const wA=(await (await getWorkspaces(a1)).json()).workspaces[0].id,wB=(await (await getWorkspaces(b)).json()).workspaces[0].id;
 assert.notEqual(wA,wB);assert.notEqual(accountA,accountB);
 for(const [workspace,name] of [[wA,'Fictional A'],[wB,'Fictional B']]){
  sql.prepare('INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES(?,?,?)').run(workspace,'customers',JSON.stringify([{name}]));
 }
 const historical=await issueSession(DB,accountA,now-120,60),alreadyRevoked=await issueSession(DB,accountA,now-60);
 const expiredCookie=cookie(historical),revokedCookie=cookie(alreadyRevoked);
 assert.equal(await revokeSession(DB,readSessionToken(new Request(origin,{headers:{Cookie:revokedCookie}})),now-30),true);
 const hash=async c=>sessionHash(readSessionToken(new Request(origin,{headers:{Cookie:c}})));
 const expiredHash=await hash(expiredCookie),revokedHash=await hash(revokedCookie);
 const sessionRow=h=>sql.prepare('SELECT * FROM account_sessions WHERE token_hash=?').get(h);
 const expiredBefore=sessionRow(expiredHash),revokedBefore=sessionRow(revokedHash);
 env.PILOT_FEEDBACK_ADMIN_ACCOUNTS=JSON.stringify([accountB]);
 const privacyPath=workspace=>'/api/workspace-privacy?'+new URLSearchParams({workspace});
 const feedbackPath=workspace=>'/api/pilot-feedback?'+new URLSearchParams({workspace});
 const businessTables=['accounts','account_identities','workspaces','memberships','workspace_documents','payment_ledger','billing_accounts','account_restrictions','pilot_feedback','workspace_deletion_requests'];
 const businessState=()=>businessTables.map(n=>sql.prepare('SELECT * FROM '+n+' ORDER BY rowid').all());
 const before=businessState(),otherBefore=sql.prepare('SELECT * FROM account_sessions WHERE account_id=?').all(accountB);
 for(const c of [a1,a2])assert.equal((await call(session,'/api/session',c)).status,200);
 assert.equal((await call(getDocument,documentPath(wA),a1)).status,200);
 assert.equal((await call(getDocument,documentPath(wB),a1)).status,404);
 assert.equal((await call(privacy,privacyPath(wA),a1)).status,200);
 assert.equal((await call(privacy,privacyPath(wA),b)).status,404);
 assert.equal((await call(feedback,'/api/pilot-feedback?summary=true',a1)).status,403);
 assert.equal((await call(feedback,'/api/pilot-feedback?summary=true',b)).status,200);

 // Removing only the email prevents fresh login, but is not cookie revocation.
 setInvited(false);
 const totalSessions=sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n;
 await assert.rejects(login(identities.a),/Pilot admission denied/);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n,totalSessions);
 assert.equal((await call(session,'/api/session',a1)).status,200);

 // Documented operator procedure, exercised only in disposable SQLite.
 const revocation=sql.prepare('UPDATE account_sessions SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL AND expires_at>?').run(now,accountA,now);
 assert.equal(Number(revocation.changes),2);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions WHERE account_id=? AND revoked_at IS NULL AND expires_at>?').get(accountA,now).n,0);
 assert.deepEqual(sessionRow(expiredHash),expiredBefore);assert.deepEqual(sessionRow(revokedHash),revokedBefore);
 assert.deepEqual(sql.prepare('SELECT * FROM account_sessions WHERE account_id=?').all(accountB),otherBefore);
 async function denied(c){
  const s=await call(session,'/api/session',c);assert.equal(s.status,401);assert.deepEqual(await s.json(),{authenticated:false});
  for(const [fn,path,method,body] of [[workspaces,'/api/workspaces'],[getDocument,documentPath(wA)],[putDocument,documentPath(wA),'PUT',{payload:[],revision:1}],[feedback,feedbackPath(wA)],[feedback,'/api/pilot-feedback?summary=true'],[postFeedback,feedbackPath(wA),'POST',{action:'clear'}],[privacy,privacyPath(wA)],[postPrivacy,privacyPath(wA),'POST',{action:'request_deletion',confirmation:'REQUEST WORKSPACE DELETION'}],[postPrivacy,privacyPath(wA),'POST',{action:'export',section:'documents'}]]){
   const r=await call(fn,path,c,method,body);assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:'Unauthorized.'});
  }
 }
 for(const c of [a1,a2,expiredCookie,revokedCookie])await denied(c);
 assert.equal((await call(session,'/api/session',b)).status,200);
 assert.deepEqual((await (await getWorkspaces(b)).json()).workspaces.map(w=>w.id),[wB]);
 assert.equal((await call(getDocument,documentPath(wA),b)).status,404);
 const otherDoc=await call(getDocument,documentPath(wB),b);assert.equal(otherDoc.status,200);assert.equal((await otherDoc.json()).payload[0].name,'Fictional B');
 assert.deepEqual(businessState(),before);

 // Re-invitation requires a fresh verified login to the same identity.
 setInvited(true);
 if(mode==='external'){
  // Re-invitation alone is insufficient if optional paid services are not paused.
  env.CUSTOMER_AI_ENABLED='true';
  await assert.rejects(login(identities.a),/Pilot admission denied/);
  env.CUSTOMER_AI_ENABLED='false';
  assert.equal((await call(session,'/api/session',b)).status,200);
 }
 const again=await login(identities.a);assert.equal(again.created,false);
 const newCookie=cookie(again);assert.notEqual(newCookie,a1);assert.notEqual(newCookie,a2);
 assert.deepEqual((await (await getWorkspaces(newCookie)).json()).workspaces.map(w=>w.id),[wA]);
 assert.equal((await (await call(getDocument,documentPath(wA),newCookie)).json()).payload[0].name,'Fictional A');
 for(const c of [a1,a2])await denied(c);
 assert.equal((await call(session,'/api/session',b)).status,200);
 assert.equal((await call(privacy,privacyPath(wA),newCookie)).status,200);
 assert.equal((await call(feedback,'/api/pilot-feedback?summary=true',newCookie)).status,403);
 assert.equal((await call(feedback,'/api/pilot-feedback?summary=true',b)).status,200);
 assert.deepEqual(businessState(),before);
});

test('denied first-time external sign-ins never provision accounts, workspaces or sessions',async t=>{
 const {sql,env,login,cookie,call,getWorkspaces}=fixture(t,'external');
 const internal=await login(identities.b);
 const internalCookie=cookie(internal);
 const internalWorkspaces=(await (await getWorkspaces(internalCookie)).json()).workspaces;
 assert.equal(internalWorkspaces.length,1);
 const tables=['accounts','account_identities','workspaces','memberships','account_sessions','workspace_documents','billing_accounts','payment_ledger','account_restrictions','pilot_feedback','workspace_deletion_requests'];
 const snapshot=()=>tables.map(name=>sql.prepare('SELECT * FROM '+name+' ORDER BY rowid').all());
 const baseline=snapshot(),config={...env};
 const denials=[
  {identity:identities.a,patch:{CUSTOMER_EXTERNAL_PILOT_ENABLED:'false'}},
  {identity:identities.a,patch:{CUSTOMER_EXTERNAL_PILOT_EMAILS:'[]'}},
  {identity:identities.a,patch:{CUSTOMER_EXTERNAL_PILOT_EMAILS:'["owner-a@example.test","owner-b@example.test"]'}},
  {identity:identities.a,patch:{CUSTOMER_EXTERNAL_PILOT_EMAILS:'["owner-a@example.test","extra-1@example.test","extra-2@example.test","extra-3@example.test"]'}},
  {identity:identities.a,patch:{WORKSPACE_PRIVACY_ENABLED:'false'}},
  {identity:identities.a,patch:{PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true'}},
  {identity:identities.a,patch:{CUSTOMER_AI_ENABLED:'true'}},
  {identity:{...identities.a,emailVerified:false},patch:{}},
  {identity:{...identities.a,subject:'uninvited',email:'uninvited@example.test'},patch:{}}
 ];
 for(const {identity,patch} of denials){
  for(const key of Object.keys(env))if(!(key in config))delete env[key];
  Object.assign(env,config,patch);
  await assert.rejects(login(identity),/Pilot admission denied/);
  assert.deepEqual(snapshot(),baseline,'denied admission must not provision or mutate business/session rows');
  assert.equal((await call(session,'/api/session',internalCookie)).status,200);
 }
 for(const key of Object.keys(env))if(!(key in config))delete env[key];
 Object.assign(env,config);
 const admitted=await login(identities.a);
 assert.equal(admitted.created,true);
 const admittedCookie=cookie(admitted);
 const admittedWorkspaces=(await (await getWorkspaces(admittedCookie)).json()).workspaces;
 assert.equal(admittedWorkspaces.length,1);
 assert.notEqual(admittedWorkspaces[0].id,internalWorkspaces[0].id);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM accounts').get().n,2);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_sessions').get().n,2);
 const admittedState=snapshot();
 env.CUSTOMER_EXTERNAL_PILOT_ENABLED='false';
 await assert.rejects(login(identities.a),/Pilot admission denied/);
 assert.deepEqual(snapshot(),admittedState,'disabled external admission must not issue a new session');
 assert.equal((await call(session,'/api/session',internalCookie)).status,200);
 // Disabling admission is deliberately not a substitute for scoped revocation.
 assert.equal((await call(session,'/api/session',admittedCookie)).status,200);
});
