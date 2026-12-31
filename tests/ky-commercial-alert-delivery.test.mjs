import test from 'node:test';
import assert from 'node:assert/strict';
import {deliverKyMonitorAlert} from '../server-preparation/ky-commercial-alert-delivery.js';
const to='support@businesscheckai.com';
const env={KY_ALERT_DELIVERY_ENABLED:'true',KY_ALERT_CF_ACCOUNT:'a'.repeat(32),KY_ALERT_CF_TOKEN:'b'.repeat(40),KY_ALERT_FROM:'monitor@alerts.businesscheckai.com',KY_ALERT_TO:to};
const page=(kind,issue=false)=>({monitorComplete:true,hasMore:false,nextCursor:null,checked:issue?1:0,[kind==='hold'?'issues':'items']:issue?[{attemptId:'fictional_sensitive_ref',reason:'renewal_hold_missing'}]:[],paymentAllowed:false});
const reader=({kind})=>page(kind,kind==='hold');
const accept=(state='delivered')=>new Response(JSON.stringify({success:true,errors:[],messages:[],result:{message_id:'<private@sample>',delivered:state==='delivered'?[to]:[],queued:state==='queued'?[to]:[],permanent_bounces:state==='bounce'?[to]:[],suppressed_recipients:state==='suppressed'?[to]:[]}}),{status:200});
function fixture(overrides={}){
 const calls=[],records=[];
 const options={env,readPage:reader,claim:async()=>true,record:async s=>{records.push(s);return true;},fetcher:async (url,opts)=>{calls.push({url,opts});return accept();},...overrides};
 return {options,calls,records};
}
test('disabled, missing claim, wrong account or recipient never scan or send',async()=>{
 for(const x of [{...env,KY_ALERT_DELIVERY_ENABLED:'false'},{...env,KY_ALERT_CF_ACCOUNT:'bad'},{...env,KY_ALERT_TO:'other@example.com'},{...env,KY_ALERT_CF_TOKEN:''}]){
  const f=fixture({env:x,readPage:()=>assert.fail('scan')});assert.equal((await deliverKyMonitorAlert(f.options)).state,'delivery_disabled');assert.equal(f.calls.length,0);
 }
});
test('complete clean scan sends nothing',async()=>{
 const f=fixture({readPage:({kind})=>page(kind),claim:()=>assert.fail('claim')});assert.equal((await deliverKyMonitorAlert(f.options)).state,'no_review_items');assert.equal(f.calls.length,0);
});
test('review sends a bounded redacted notification once; no human acknowledgement or payment grant',async()=>{
 const f=fixture({fictional:true});const r=await deliverKyMonitorAlert(f.options);
 assert.equal(r.state,'provider_reported_delivered');assert.equal(r.acknowledged,false);assert.equal(r.paymentAllowed,false);assert.equal(f.calls.length,1);assert.deepEqual(f.records,['provider_reported_delivered']);
 const {url,opts}=f.calls[0];assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+env.KY_ALERT_CF_ACCOUNT+'/email/sending/send');assert.equal(opts.redirect,'manual');
 const body=JSON.parse(opts.body);assert.equal(body.to,to);assert.match(body.subject,/^\[FICTIONAL TEST\]/);assert.match(body.text,/Checkout holds: 1 review item/);assert.doesNotMatch(body.text,/fictional_sensitive_ref|private@sample/);
});
test('missing page, access denied, malformed page alert generically without partial records',async()=>{
 for(const readPage of [({kind})=>kind==='hold'?page(kind,true):Promise.reject(Object.assign(Error('private'),{status:403})),()=>({wrong:'secret'})]){
  const f=fixture({readPage});await deliverKyMonitorAlert(f.options);const body=JSON.parse(f.calls[0].opts.body);assert.match(body.text,/Coverage: incomplete or unverified/);assert.doesNotMatch(body.text,/fictional_sensitive_ref|Checkout holds:|secret|private/);
 }
});
test('claim rejection prevents send; no retry on bounce, queued, suppressed, malformed, timeout or unexpected status',async()=>{
 const f=fixture({claim:async()=>false});assert.equal((await deliverKyMonitorAlert(f.options)).state,'claim_unverified');assert.equal(f.calls.length,0);
 for(const [mock,state] of [[()=>accept('queued'),'queued_unverified'],[()=>accept('bounce'),'delivery_failed'],[()=>accept('suppressed'),'delivery_failed'],[()=>new Response('{}',{status:200}),'delivery_unverified'],[()=>new Response('',{status:403}),'delivery_failed'],[()=>new Response('',{status:503}),'delivery_unverified'],[()=>{throw Error('secret');},'delivery_unverified']]){
  let n=0;const f=fixture({fetcher:async()=>{n++;return mock();}});const r=await deliverKyMonitorAlert(f.options);assert.equal(r.state,state);assert.equal(r.escalationRequired,true);assert.equal(r.acknowledged,false);assert.equal(n,1);assert.deepEqual(f.records,[state]);
 }
});
test('failure to record provider outcome requires escalation; never retry',async()=>{
 const f=fixture({record:async()=>false});const r=await deliverKyMonitorAlert(f.options);assert.equal(r.state,'record_unverified');assert.equal(r.escalationRequired,true);assert.equal(f.calls.length,1);
});
