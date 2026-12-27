// Controlled fictional local acceptance. Real API handlers; no identity provider,
// real customer records, network/provider calls, staging DB or live billing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {issueSession} from '../server-preparation/sessions.js';
import {emptyGrowth} from '../growth-engine.js';
import {emptyWebsite} from '../website-builder-core.js';
import {onRequestGet as listWorkspaces} from '../functions/api/workspaces.js';
import {onRequestGet as readDocument,onRequestPost as createDocument,onRequestPut as updateDocument} from '../functions/api/documents.js';
import {onRequestPost as privacy} from '../functions/api/workspace-privacy.js';
import {onRequestPost as logout} from '../functions/api/logout.js';
import {onRequestPost as ai} from '../functions/api/chat.js';
import {onRequestPost as billing} from '../functions/api/payment-sandbox.js';
import {onRequestPut as leadPage} from '../functions/api/website-leads.js';
const origin='https://businesscheck-staging.pages.dev';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 const folder=new URL('../database/',import.meta.url);
 for(const file of readdirSync(folder).filter(f=>/^\d{3}_.+\.sql$/.test(f)).sort())sql.exec(readFileSync(new URL(file,folder),'utf8'));
 sql.exec("INSERT INTO accounts(id,email) VALUES('a','a@example.test'),('b','b@example.test'),('m','member@example.test'); INSERT INTO workspaces(id,name) VALUES('wa','Fictional A'),('wb','Fictional B'); INSERT INTO memberships VALUES('wa','a','owner'),('wb','b','owner'),('wa','m','member');");
 const DB={prepare(query){return {bind(...args){
  const execute=()=>{const stmt=sql.prepare(query);if(/^\s*SELECT\b/i.test(query)||/\bRETURNING\b/i.test(query)){const results=stmt.all(...args);return {success:true,results,meta:{changes:results.length}};}const info=stmt.run(...args);return {success:true,results:[],meta:{changes:Number(info.changes)}};};
  return {first:async()=>sql.prepare(query).get(...args)??null,all:async()=>execute(),run:async()=>execute(),execute};
 }};},async batch(statements){sql.exec('BEGIN');try{const result=statements.map(s=>s.execute());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 return {sql,DB};
}
test('no-charge fictional owners and member: actual API isolation, revision, export, no-charge gates and logout',async t=>{
 const {sql,DB}=fixture();t.after(()=>sql.close());
 let external=0;
 t.mock.method(globalThis,'fetch',async()=>{external++;throw Error('Network forbidden');});
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_EXTERNAL_PILOT_ENABLED:'false',WORKSPACE_PRIVACY_ENABLED:'true',CUSTOMER_AI_ENABLED:'false',PROTOTYPE_AI_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false',WEBSITE_LEADS_ENABLED:'false',PAYMENT_SANDBOX_ORIGIN:origin,AI:{run:async()=>{external++;throw Error('Provider forbidden');}}};
 const now=Math.floor(Date.now()/1000),cookies={};for(const id of ['a','b','m'])cookies[id]=(await issueSession(DB,id,now)).cookie.split(';')[0];
 const call=(fn,path,who,method='GET',body)=>fn({env,request:new Request(origin+path,{method,headers:{...(who?{Cookie:cookies[who]}:{}),Origin:origin,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)})});
 const doc=(w,key)=>'/api/documents?workspace='+w+'&key='+key;
 assert.deepEqual((await (await call(listWorkspaces,'/api/workspaces','a')).json()).workspaces.map(w=>w.id),['wa']);
 assert.deepEqual((await (await call(listWorkspaces,'/api/workspaces','b')).json()).workspaces.map(w=>w.id),['wb']);
 assert.equal((await call(readDocument,doc('wa','growth'),null)).status,401);
 for(const [workspace,owner] of [['wa','a'],['wb','b']]){
  const draft={...emptyGrowth(),goal:{revenueCents:10000,date:'2027-01-01'}};
  assert.equal((await call(createDocument,doc(workspace,'growth'),owner,'POST',{payload:draft,revision:0})).status,201);
  assert.equal((await call(createDocument,doc(workspace,'website'),owner,'POST',{payload:{...emptyWebsite(),name:'Fictional '+owner},revision:0})).status,201);
 }
 assert.equal((await call(readDocument,doc('wa','growth'),'b')).status,404);
 assert.equal((await call(readDocument,doc('wa','website'),'m')).status,404);
 assert.equal((await call(updateDocument,doc('wa','growth'),'m','PUT',{payload:emptyGrowth(),revision:1})).status,409);
 const good=await call(updateDocument,doc('wa','growth'),'a','PUT',{payload:{...emptyGrowth(),autopilot:true},revision:1});assert.equal(good.status,200);assert.equal((await good.json()).revision,2);
 assert.equal((await call(updateDocument,doc('wa','growth'),'a','PUT',{payload:emptyGrowth(),revision:1})).status,409);
 assert.equal((await (await call(readDocument,doc('wa','growth'),'a')).json()).payload.autopilot,true);
 assert.equal((await call(privacy,'/api/workspace-privacy?workspace=wa','b','POST',{action:'export',section:'documents'})).status,404);
 const exported=await call(privacy,'/api/workspace-privacy?workspace=wa','a','POST',{action:'export',section:'documents'});assert.equal(exported.status,200);
 const data=await exported.json();assert.equal(data.workspace.id,'wa');assert.equal(data.data.documents.length,2);assert.doesNotMatch(JSON.stringify(data),/Fictional b|b@example.test|token_hash/);
 const deletion=await call(privacy,'/api/workspace-privacy?workspace=wa','a','POST',{action:'request_deletion',confirmation:'REQUEST WORKSPACE DELETION'});assert.equal(deletion.status,201);
 const pending=await deletion.json();assert.equal(pending.deletionPerformed,false);assert.equal((await call(readDocument,doc('wa','growth'),'a')).status,200);
 assert.equal((await call(privacy,'/api/workspace-privacy?workspace=wa','a','POST',{action:'cancel_deletion',requestId:pending.pending.id})).status,200);
 assert.equal((await call(ai,'/api/chat','a','POST',{workspace:'wa',message:'Fictional review'})).status,503);
 assert.equal((await call(billing,'/api/payment-sandbox','a','POST',{workspace:'wa',action:'subscription'})).status,503);
 assert.equal((await call(leadPage,'/api/website-leads?workspace=wa','a','PUT',{slug:'fictional-a',businessName:'Fictional A',enabled:true,privacyUrl:'https://example.test/privacy',revision:0,publishConfirmation:'PUBLISH QUOTE PAGE'})).status,503);
 assert.equal(external,0);
 const signedOut=await call(logout,'/api/logout','a','POST');assert.equal(signedOut.status,200);assert.match(signedOut.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal((await call(readDocument,doc('wa','growth'),'a')).status,401);assert.equal((await call(readDocument,doc('wb','growth'),'b')).status,200);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_ledger').get().n,0);
});

test('linked customer to recorded payment: real handlers, conflict and tenant protection, reload and read-only reporting',async t=>{
 const {sql,DB}=fixture();t.after(()=>sql.close());let external=0;
 t.mock.method(globalThis,'fetch',async()=>{external++;throw Error('Network forbidden');});
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',CUSTOMER_AI_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false'};
 const cookies={};for(const id of ['a','b','m'])cookies[id]=(await issueSession(DB,id,Math.floor(Date.now()/1000))).cookie.split(';')[0];
 const call=(fn,key,who,method='GET',body,workspace='wa')=>fn({env,request:new Request(origin+'/api/documents?'+new URLSearchParams({workspace,key}),{method,headers:{Cookie:cookies[who],Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})});
 const post=(key,payload,who='a',workspace='wa')=>call(createDocument,key,who,'POST',{payload,revision:0},workspace);
 const put=(key,payload,revision,who='a')=>call(updateDocument,key,who,'PUT',{payload,revision});
 const get=(key,who='a')=>call(readDocument,key,who);
 const customer={id:'customer-a',name:'Fictional customer A',status:'active',followUp:'2026-12-26'};
 assert.equal((await post('customers',{records:[customer]})).status,201);
 assert.equal((await post('customers',{records:[{id:'customer-b',name:'Fictional customer B'}]},'b','wb')).status,201);
 const quote={id:'q1',customerId:customer.id,customer:customer.name,status:'draft',createdAt:'2026-12-26T10:00:00Z',items:[{description:'Fictional service',quantity:2,price:4500}],subtotal:9000,taxCents:0,total:9000};
 assert.equal((await post('drafts',{quotes:[{...quote,customerId:'customer-b',customer:'Fictional customer B'}]})).status,409);
 assert.equal((await post('drafts',{quotes:[quote]},'m')).status,409);
 assert.equal((await post('drafts',{quotes:[quote]})).status,201);
 const accepted={quotes:[{...quote,status:'accepted'}]};
 assert.equal((await put('drafts',accepted,1,'b')).status,409);
 assert.equal((await get('drafts','b')).status,404);
 assert.equal((await put('drafts',accepted,1)).status,200);
 assert.equal((await put('drafts',accepted,1)).status,409);
 const invoice={...quote,id:'i1',quoteId:quote.id,status:'draft',paidCents:0};
 const draft={...accepted,invoices:[invoice]};
 assert.equal((await put('drafts',draft,2)).status,200);
 assert.equal((await put('drafts',{...draft,invoices:[invoice,{...invoice,id:'i2'}]},3)).status,400);
 const issued={...accepted,invoices:[{...invoice,status:'issued',dueDate:'2026-12-25'}]};
 const paymentTime=new Date(Date.now()-60000).toISOString();
 const paid={...accepted,invoices:[{...issued.invoices[0],paidCents:3000,payments:[{id:'p1',amountCents:3000,recordedAt:paymentTime}]}]};
 assert.equal((await put('drafts',paid,3)).status,400);
 assert.equal((await put('drafts',issued,3)).status,200);
 const futurePayment=structuredClone(paid);
 futurePayment.invoices[0].payments[0].recordedAt=new Date(Date.now()+86400000).toISOString();
 assert.equal((await put('drafts',futurePayment,4)).status,400);
 const batched=structuredClone(paid);
 batched.invoices[0].payments.push({id:'p2',amountCents:1000,recordedAt:paymentTime});
 batched.invoices[0].paidCents=4000;
 assert.equal((await put('drafts',batched,4)).status,400);
 assert.equal((await put('drafts',paid,4)).status,200);
 assert.equal((await put('drafts',paid,4)).status,409);
 assert.equal((await put('drafts',issued,5)).status,400); // no deletion or rewriting a payment
 const reloaded=await(await get('drafts')).json();
 assert.deepEqual(reloaded,{revision:5,payload:paid});
 const {summarizeFinances}=await import('../financial-summary.js');
 const report=summarizeFinances(reloaded.payload,{},paymentTime.slice(0,7));
 assert.equal(report.received,3000);assert.equal(report.outstanding,6000);
 const {businessBriefing}=await import('../business-briefing.js');
 const briefing=businessBriefing({customers:{records:[customer]},drafts:reloaded.payload,performance:{}},'owner','2026-12-26');
 assert.match(JSON.stringify(briefing),/\$60\.00/);assert.ok(briefing.drafts.some(d=>d.title==='Invoice follow-up draft'));
 assert.doesNotMatch(JSON.stringify(briefing),/Fictional customer A|customer-a/);
 const correction={id:'c1',paymentId:'p1',recordedAt:new Date().toISOString()};
 const corrected={...paid,invoices:[{...paid.invoices[0],paidCents:0,paymentCorrections:[correction]}]};
 assert.equal((await put('drafts',corrected,5,'b')).status,409);
 assert.equal((await put('drafts',corrected,5,'m')).status,409);
 assert.equal((await put('drafts',corrected,4)).status,409);
 assert.equal((await put('drafts',{...corrected,invoices:[{...corrected.invoices[0],paymentCorrections:[{...correction,recordedAt:new Date(Date.now()+86400000).toISOString()}]}]},5)).status,400);
 assert.equal((await put('drafts',corrected,5)).status,200);
 assert.equal((await put('drafts',paid,6)).status,400);
 const correctedReload=await(await get('drafts')).json();
 assert.deepEqual(correctedReload,{revision:6,payload:corrected});
 assert.equal(summarizeFinances(correctedReload.payload,{},paymentTime.slice(0,7)).received,0);
 assert.equal(summarizeFinances(correctedReload.payload,{}).outstanding,9000);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM payment_ledger').get().n,0);
 assert.equal(external,0);
});

// All canonical industry examples must work without role or authorization changes.
import {publicIndustryExample} from '../pilot-preview.js';
import {industryGuideOptions,industryStarterGuide} from '../onboarding-personalization.js';
test('public industry examples are limited to canonical service presets',()=>{
 const names=industryGuideOptions();
 assert.equal(names.length,15);
 assert.equal(new Set(names).size,15);
 for(const name of names){
  const example=publicIndustryExample(name);
  assert.equal(example.name,name);
  assert.equal(example.tools.length,3);
  assert.ok(example.tools.every(tool=>tool.description&&tool.label));
  assert.equal(industryStarterGuide({industry:name},'member',['quotes','jobs','customers']),null);
 }
 assert.equal(publicIndustryExample('Retail'),null);
 assert.equal(publicIndustryExample(null),null);
});
