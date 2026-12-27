import test from 'node:test';
import assert from 'node:assert/strict';
import {localCustomerFollowup,localReactivationCampaign} from '../customer-manager.js';

test('local follow-up templates are status-specific and contain placeholders only',()=>{
 const states=['prospective','active','inactive','former',undefined,'PRIVATE_MARKER'];
 const drafts=states.map(localCustomerFollowup);
 assert.equal(new Set(drafts.slice(0,4)).size,4);
 for(const draft of drafts){
  assert.match(draft,/\[customer name\]/);
  assert.match(draft,/\[business name\]/);
  assert.doesNotMatch(draft,/PRIVATE_MARKER|https?:|@|discount|guarantee/i);
 }
 assert.equal(drafts[4],drafts[5]);
});
test('local reactivation draft requires a saved inactive record and excludes all record text',()=>{
 for(const records of [null,[],[{}],[{status:'former'}],[{status:'active'}]])assert.equal(localReactivationCampaign(records),null);
 const sample={id:'PRIVATE_ID',name:'PRIVATE_NAME',email:'private@example.test',service:'PRIVATE_SERVICE',notes:'PRIVATE_NOTES',status:'inactive'};
 const result=localReactivationCampaign([sample]);
 assert.match(result,/^Subject: Checking in from \[business name\]/);
 assert.doesNotMatch(result,/PRIVATE_|private@example/);
 assert.equal(result,localReactivationCampaign([{status:'inactive'}]));
});

// Two distinct fictional sessions emulate two devices using actual API handlers
// and the full disposable SQLite schema. This is not hosted/OIDC acceptance.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {issueSession} from '../server-preparation/sessions.js';
import {onRequestGet as getDocument,onRequestPost as createDocument,onRequestPut as updateDocument} from '../functions/api/documents.js';
import {onRequestPost as logout} from '../functions/api/logout.js';
test('two sessions share saved customer/profile revisions, reject stale writes and isolate other workspaces',async t=>{
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const folder=new URL('../database/',import.meta.url);
 for(const file of readdirSync(folder).filter(f=>/^\d{3}_.+\.sql$/.test(f)).sort())sql.exec(readFileSync(new URL(file,folder),'utf8'));
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'),('m','m@example.test'); INSERT INTO workspaces(id,name) VALUES('wa','Fictional A'),('wb','Fictional B'); INSERT INTO memberships VALUES('wa','a','owner'),('wb','b','owner'),('wa','m','member');");
 const DB={prepare(query){return {bind(...args){return {
  first:async()=>sql.prepare(query).get(...args)??null,
  run:async()=>({meta:{changes:Number(sql.prepare(query).run(...args).changes)}})
 };}};}};
 let external=0;t.mock.method(globalThis,'fetch',async()=>{external++;throw Error('Network forbidden');});
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_AI_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false'};
 const now=Math.floor(Date.now()/1000);
 const session=async id=>(await issueSession(DB,id,now)).cookie.split(';')[0];
 const phone=await session('a'),desktop=await session('a'),other=await session('b'),member=await session('m');
 assert.notEqual(phone,desktop);
 const origin='https://businesscheck-staging.pages.dev';
 const make=(cookie,path,method,body)=>({env,request:new Request(origin+path,{method,headers:{Cookie:cookie,Origin:origin,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)})});
 const path=(key,workspace='wa')=>'/api/documents?'+new URLSearchParams({key,workspace});
 const create=(cookie,key,payload,workspace)=>createDocument(make(cookie,path(key,workspace),'POST',{payload,revision:0}));
 const read=(cookie,key,workspace)=>getDocument(make(cookie,path(key,workspace),'GET'));
 const update=(cookie,key,payload,revision,workspace)=>updateDocument(make(cookie,path(key,workspace),'PUT',{payload,revision}));
 const get=async(cookie,key,workspace)=>{const r=await read(cookie,key,workspace);assert.equal(r.status,200);return r.json();};
 const p1={name:'Fictional business',industry:'Cleaning',businessStage:'solo',biggestChallenge:'customers',desiredOutcome:'customers',customerCountBand:'1-10'};
 const c1={records:[{id:'a1',name:'Fictional customer',status:'active',followUp:'2027-01-02'}]};
 assert.equal((await create(phone,'profile',p1)).status,201);
 assert.equal((await create(phone,'customers',c1)).status,201);
 const oldProfile=await get(desktop,'profile'),oldCustomers=await get(desktop,'customers');
 assert.deepEqual(oldProfile,{payload:p1,revision:1});
 assert.deepEqual(oldCustomers,{payload:c1,revision:1});
 const p2={...p1,desiredOutcome:'jobs'};
 const c2={records:[{...c1.records[0],status:'inactive',followUp:'2027-01-05'}]};
 assert.equal((await update(phone,'profile',p2,1)).status,200);
 assert.equal((await update(phone,'customers',c2,1)).status,200);
 assert.equal((await update(desktop,'customers',oldCustomers.payload,oldCustomers.revision)).status,409);
 assert.equal((await update(desktop,'profile',oldProfile.payload,oldProfile.revision)).status,409);
 const refreshed=await get(desktop,'customers');
 assert.deepEqual(refreshed,{payload:c2,revision:2});
 assert.deepEqual(await get(desktop,'profile'),{payload:p2,revision:2});
 assert.ok(localReactivationCampaign(refreshed.payload.records));
 const c3={records:[{...c2.records[0],followUp:'2027-01-08'}]};
 assert.equal((await update(desktop,'customers',c3,refreshed.revision)).status,200);
 assert.deepEqual(await get(phone,'customers'),{payload:c3,revision:3});
 assert.equal((await create(other,'customers',{records:[{id:'b1',name:'Other fictional customer',status:'active'}]},'wb')).status,201);
 for(const cookie of [other,member]){
  assert.equal((await read(cookie,'profile')).status,404);
  assert.equal((await read(cookie,'customers')).status,404);
  assert.equal((await update(cookie,'customers',c1,3)).status,409);
 }
 assert.equal((await read(phone,'customers','wb')).status,404);
 assert.equal((await logout(make(phone,'/api/logout','POST'))).status,200);
 assert.equal((await read(phone,'customers')).status,401);
 assert.deepEqual(await get(desktop,'customers'),{payload:c3,revision:3});
 assert.equal(external,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_ledger').get().n,0);
});
