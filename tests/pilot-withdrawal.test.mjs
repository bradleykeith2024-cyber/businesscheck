import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {beginAuthorization} from '../server-preparation/oidc-flow.js';
import {storeLoginState} from '../server-preparation/oidc-state.js';
import {finishAuthorization} from '../server-preparation/oidc-callback.js';
import {pilotAllowsIdentity} from '../server-preparation/pilot-admission.js';
import {issueSession,revokeSession,readSessionToken,sessionHash} from '../server-preparation/sessions.js';
import {onRequestGet as session} from '../functions/api/session.js';
import {onRequestGet as workspaces} from '../functions/api/workspaces.js';
import {onRequestGet as getDocument,onRequestPut as putDocument} from '../functions/api/documents.js';
import {onRequestGet as feedback} from '../functions/api/pilot-feedback.js';

const origin='https://pilot.example.test',issuer='https://id.example.test';
const identities={
 a:{issuer,subject:'pilot-a',email:'owner-a@example.test',emailVerified:true},
 b:{issuer,subject:'pilot-b',email:'owner-b@example.test',emailVerified:true}
};
function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const file of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(file,dir),'utf8'));
 const result=(query,args)=>({success:true,meta:{changes:Number(sql.prepare(query).run(...args).changes)}});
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
  CUSTOMER_PILOT_EMAILS:JSON.stringify(Object.values(identities).map(i=>i.email))};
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
   if(!pilotAllowsIdentity(identity,env))throw Error('Pilot admission denied');
   return identity;
  }});
 }
 const cookie=result=>result.cookie.split(';')[0];
 const call=(handler,path,c,method='GET',body)=>handler({request:new Request(origin+path,{method,headers:{Cookie:c,Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env});
 const getWorkspaces=c=>call(workspaces,'/api/workspaces',c);
 const documentPath=workspace=>'/api/documents?'+new URLSearchParams({workspace,key:'customers'});
 return {sql,DB,now,env,login,cookie,call,getWorkspaces,documentPath};
}

test('withdrawing and re-inviting one fictional pilot owner revokes old sessions without affecting another business',async t=>{
 const {sql,DB,now,env,login,cookie,call,getWorkspaces,documentPath}=fixture(t);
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
 const businessTables=['accounts','account_identities','workspaces','memberships','workspace_documents','payment_ledger','billing_accounts','account_restrictions','pilot_feedback'];
 const businessState=()=>businessTables.map(n=>sql.prepare('SELECT * FROM '+n+' ORDER BY rowid').all());
 const before=businessState(),otherBefore=sql.prepare('SELECT * FROM account_sessions WHERE account_id=?').all(accountB);
 for(const c of [a1,a2])assert.equal((await call(session,'/api/session',c)).status,200);
 assert.equal((await call(getDocument,documentPath(wA),a1)).status,200);
 assert.equal((await call(getDocument,documentPath(wB),a1)).status,404);

 // Removing only the email prevents fresh login, but is not cookie revocation.
 env.CUSTOMER_PILOT_EMAILS=JSON.stringify([identities.b.email]);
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
  for(const [fn,path,method,body] of [[workspaces,'/api/workspaces'],[getDocument,documentPath(wA)],[putDocument,documentPath(wA),'PUT',{payload:[],revision:1}],[feedback,'/api/pilot-feedback?'+new URLSearchParams({workspace:wA})]]){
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
 env.CUSTOMER_PILOT_EMAILS=JSON.stringify([identities.a.email,identities.b.email]);
 const again=await login(identities.a);assert.equal(again.created,false);
 const newCookie=cookie(again);assert.notEqual(newCookie,a1);assert.notEqual(newCookie,a2);
 assert.deepEqual((await (await getWorkspaces(newCookie)).json()).workspaces.map(w=>w.id),[wA]);
 assert.equal((await (await call(getDocument,documentPath(wA),newCookie)).json()).payload[0].name,'Fictional A');
 for(const c of [a1,a2])await denied(c);
 assert.equal((await call(session,'/api/session',b)).status,200);
 assert.deepEqual(businessState(),before);
});
