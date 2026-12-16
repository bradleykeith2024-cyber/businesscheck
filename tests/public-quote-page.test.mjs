import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequestGet,onRequestPost} from '../functions/quote/[slug].js';

const slug='example-services',url='https://example.test/quote/'+slug;
const page={workspace_id:'workspace-one',revision:3,slug,business_name:'Example <script>alert(1)</script>',service_summary:'Mowing & more',service_area:'Somerset',phone:'+16065550123',trust_statement:'Locally owned',privacy_url:'https://example.test/privacy'};
function setup({enabled=true,record=page,changes=1,success=true}={}){
 const writes=[];
 const env={WEBSITE_LEADS_ENABLED:String(enabled),DB:{prepare(sql){return {bind(...args){return {async first(){assert.match(sql,/enabled=1/);return record;},async run(){writes.push({sql,args});return {success,meta:{changes}};}};}};}}};
 return {env,writes};
}
const fields={name:'Sam',serviceRequest:'Mowing estimate',phone:'6065550123',email:'',preferredContact:'phone',contactConsent:'yes',website:''};
const get=env=>onRequestGet({request:new Request(url),env,params:{slug}});
function post(env,changes={},origin='https://example.test'){
 return onRequestPost({request:new Request(url,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({...fields,...changes})}),env,params:{slug}});
}
test('public quote page escapes business content and exposes no internal identifiers',async()=>{
 const {env}=setup(),response=await get(env),body=await response.text();
 assert.equal(response.status,200);assert.match(body,/&lt;script&gt;/);assert.doesNotMatch(body,/<script>|workspace-one/);
 assert.match(body,/tel:\+16065550123/);assert.match(body,/sms:\+16065550123/);assert.match(body,/https:\/\/example.test\/privacy/);
 assert.equal(response.headers.get('Cache-Control'),'no-store');assert.match(response.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
});
test('disabled or unpublished pages are not exposed',async()=>{
 for(const options of [{enabled:false},{record:null},{record:{...page,privacy_url:'javascript:alert(1)'}}]){
  const {env,writes}=setup(options);assert.equal((await get(env)).status,404);assert.equal((await post(env)).status,404);assert.equal(writes.length,0);
 }
});
test('successful submission is scoped to exact published workspace and revision',async()=>{
 const {env,writes}=setup(),response=await post(env);
 assert.equal(response.status,200);assert.match(await response.text(),/Request received/);assert.equal(writes.length,1);
 assert.match(writes[0].sql,/p.workspace_id=\? AND p.revision=\?/);assert.deepEqual(writes[0].args.slice(1,6),['Sam','+16065550123','','Mowing estimate','phone']);assert.deepEqual(writes[0].args.slice(8,11),[slug,'workspace-one',3]);
});
test('consent, contact info, honeypot and cross-origin requests are checked before insertion',async()=>{
 const {env,writes}=setup();
 for(const change of [{contactConsent:''},{phone:''},{website:'bot'},{name:'x'.repeat(121)}])assert.equal((await post(env,change)).status,400);
 assert.equal((await post(env,{},'https://other.test')).status,403);assert.equal(writes.length,0);
});
test('burst cap or a stale publication does not produce a false success',async()=>{
 const {env}=setup({changes:0}),response=await post(env);assert.equal(response.status,429);assert.doesNotMatch(await response.text(),/Request received/);
 const failed=setup({success:false});assert.equal((await post(failed.env)).status,503);
});
