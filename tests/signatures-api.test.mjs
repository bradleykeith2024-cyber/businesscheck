import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash} from '../server-preparation/sessions.js';
import {signatureDigest} from '../server-preparation/signature-snapshot.js';
import {onRequestGet,onRequestPost,onRequestDelete} from '../functions/api/signatures.js';
async function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const name of ['001_workspace','005_identity','012_signature_requests'])sql.exec(readFileSync(new URL('../database/'+name+'.sql',import.meta.url),'utf8'));
 sql.exec(`CREATE TABLE account_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT,revoked_at INTEGER,created_at INTEGER,expires_at INTEGER);
 CREATE TABLE account_restrictions(account_id TEXT,kind TEXT,starts_at INTEGER,ends_at INTEGER,revoked_at INTEGER);
 INSERT INTO accounts(id,email) VALUES ('alice','alice@example.test'),('bob','bob@example.test'),('carol','carol@example.test');
 INSERT INTO account_identities VALUES ('issuer','alice','alice'),('issuer','bob','bob');
 INSERT INTO workspaces(id,name) VALUES ('a','Business A'),('b','Business B');
 INSERT INTO memberships VALUES ('a','alice','owner'),('b','bob','owner');`);
 const source={documents:[{id:'doc1',name:'Agreement',body:'Original terms'}]};
 sql.prepare("INSERT INTO workspace_documents(workspace_id,document_key,payload) VALUES('a','contracts',?)").run(JSON.stringify(source));
 const tokens={alice:'a'.repeat(64),bob:'b'.repeat(64),carol:'c'.repeat(64)},now=Math.floor(Date.now()/1000);
 for(const [account,token] of Object.entries(tokens))sql.prepare('INSERT INTO account_sessions VALUES(?,?,NULL,?,?)').run(await sessionHash(token),account,now-60,now+3600);
 const DB={prepare(query){return {bind(...args){return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>({success:true,results:sql.prepare(query).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})};}};}};
 async function call(account,params={},method='GET',body,origin='https://example.com',enabled='true'){
  const request=new Request('https://example.com/api/signatures?'+new URLSearchParams(params),{method,headers:{Cookie:'__Host-bc_session='+tokens[account],Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return ({GET:onRequestGet,POST:onRequestPost,DELETE:onRequestDelete})[method]({request,env:{DB,CUSTOMER_AUTH_ENABLED:'true',SIGNATURES_ENABLED:enabled}});
 }
 async function create(email='bob@example.test'){
  const response=await call('alice',{action:'create',workspace:'a'},'POST',{documentId:'doc1',email,revision:1});
  assert.equal(response.status,201);return response.json();
 }
 return {sql,call,create,now};
}
const consent=digest=>({name:'Bob',document_sha256:digest,consent:true,consentVersion:'bc-sign-v1'});
test('only authorized managers create snapshots, and only verified recipients see them',async t=>{
 const {call,create,sql}=await fixture(t);
 assert.equal((await call('alice',{},'GET',undefined,'https://example.com','false')).status,503);
 assert.equal((await call('bob',{action:'create',workspace:'a'},'POST',{documentId:'doc1',email:'bob@example.test',revision:1})).status,409);
 assert.equal((await call('alice',{action:'create',workspace:'a'},'POST',{documentId:'doc1',email:'bob@example.test',revision:2})).status,409);
 const r=await create();
 assert.equal(r.document_sha256,await signatureDigest('Agreement','Original terms'));
 assert.deepEqual((await (await call('carol')).json()).signatures,[]);
 assert.equal((await call('carol',{id:r.id})).status,404);
 assert.equal((await (await call('bob')).json()).signatures[0].id,r.id);
 assert.equal((await (await call('bob',{id:r.id})).json()).signature.document_body,'Original terms');
 sql.prepare("UPDATE workspace_documents SET payload='{}',revision=2 WHERE workspace_id='a'").run();
 assert.equal((await (await call('bob',{id:r.id})).json()).signature.document_body,'Original terms');
});
test('consent, digest, correct recipient and one-time signature are enforced',async t=>{
 const {call,create}=await fixture(t);const r=await create(),p={action:'sign',id:r.id};
 assert.equal((await call('alice',p,'POST',consent(r.document_sha256))).status,409);
 assert.equal((await call('bob',p,'POST',{...consent(r.document_sha256),consent:false})).status,400);
 assert.equal((await call('bob',p,'POST',consent('0'.repeat(64)))).status,409);
 assert.equal((await call('bob',p,'POST',consent(r.document_sha256),'https://other.example')).status,403);
 assert.equal((await call('bob',p,'POST',consent(r.document_sha256))).status,200);
 assert.equal((await call('bob',p,'POST',consent(r.document_sha256))).status,409);
 assert.equal((await call('alice',{id:r.id,workspace:'a'},'DELETE')).status,409);
 const signed=(await (await call('bob',{id:r.id})).json()).signature;
 assert.equal(signed.status,'signed');assert.equal(signed.signer_name,'Bob');
});
test('revoked requests cannot be signed or accessed by recipient',async t=>{
 const {call,create}=await fixture(t);const r=await create();
 assert.equal((await call('bob',{id:r.id,workspace:'a'},'DELETE')).status,409);
 assert.equal((await call('alice',{id:r.id,workspace:'a'},'DELETE')).status,200);
 assert.equal((await call('bob',{id:r.id})).status,404);
 assert.equal((await call('bob',{action:'sign',id:r.id},'POST',consent(r.document_sha256))).status,409);
});
