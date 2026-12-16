import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestGet,onRequestPost} from '../functions/book/[slug].js';
const slug='example-services',url='https://example.test/book/'+slug;
const now=Math.floor(Date.now()/1000);
const page={workspace_id:'private-workspace',page_revision:2,booking_revision:4,slug,business_name:'Example <script>alert(1)</script>',service_summary:'Lawn care',phone:'+16065550123',privacy_url:'https://example.test/privacy',timezone:'America/New_York'};
const slots=[{id:'slot-1',service:'Lawn estimate',starts_at:now+7200,ends_at:now+10800}];
function setup({enabled=true,record=page,available=slots,changes=1}={}){
 const writes=[];
 const env={WEBSITE_BOOKING_ENABLED:String(enabled),WEBSITE_LEADS_ENABLED:'true',DB:{prepare(sql){return {bind(...args){return {async first(){assert.match(sql,/p.enabled=1 AND b.enabled=1/);return record;},async all(){assert.match(sql,/s.active=1/);return {success:true,results:available};},async run(){writes.push({sql,args});return {success:true,meta:{changes}};}};}};}}};
 return {env,writes};
}
const fields={pageRevision:'2',bookingRevision:'4',slotId:'slot-1',name:'Sam',phone:'6065550123',email:'',preferredContact:'phone',details:'Estimate',contactConsent:'yes',website:''};
const get=env=>onRequestGet({env,params:{slug}});
const post=(env,changes={},origin='https://example.test')=>onRequestPost({env,params:{slug},request:new Request(url,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({...fields,...changes})})});
test('booking page lists public slots and timezone without exposing workspace identifiers',async()=>{
 const {env}=setup(),response=await get(env),body=await response.text();
 assert.equal(response.status,200);assert.match(body,/Lawn estimate/);assert.match(body,/America\/New_York/);assert.match(body,/&lt;script&gt;/);
 assert.doesNotMatch(body,/<script>|private-workspace/);assert.equal(response.headers.get('Cache-Control'),'no-store');
});
test('disabled booking, missing page and invalid privacy policy are not exposed',async()=>{
 for(const options of [{enabled:false},{record:null},{record:{...page,privacy_url:'javascript:alert(1)'}}]){
  const {env,writes}=setup(options);assert.equal((await get(env)).status,404);assert.equal((await post(env)).status,404);assert.equal(writes.length,0);
 }
});
test('requests validate consent and revisions before any write',async()=>{
 const {env,writes}=setup();assert.equal((await post(env,{contactConsent:''})).status,400);assert.equal((await post(env,{website:'bot'})).status,400);assert.equal((await post(env,{bookingRevision:'3'})).status,409);assert.equal((await post(env,{},'https://other.test')).status,403);assert.equal(writes.length,0);
});
test('successful insertion is tenant scoped and explicitly pending',async()=>{
 const {env,writes}=setup(),response=await post(env);assert.equal(response.status,200);assert.match(await response.text(),/not a confirmed appointment/);assert.equal(writes.length,1);assert.match(writes[0].sql,/s.workspace_id=\?/);assert.match(writes[0].sql,/p.revision=\?/);assert.match(writes[0].sql,/b.revision=\?/);assert.match(writes[0].sql,/ON CONFLICT DO NOTHING/);assert.equal(writes[0].args[8],'slot-1');assert.equal(writes[0].args[9],'private-workspace');
});
test('unavailable slots do not produce a false booking confirmation',async()=>{
 const {env}=setup({available:[],changes:0});const response=await post(env);assert.equal(response.status,409);assert.doesNotMatch(await response.text(),/<h2>Request received/);
 assert.match(await (await get(env)).text(),/No appointment times/);
});
