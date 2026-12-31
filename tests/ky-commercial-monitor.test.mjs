import test from 'node:test';
import assert from 'node:assert/strict';
import {scanKyCommercialMonitor,formatKyMonitorAlert} from '../ky-commercial-monitor-core.js';
import {createKyScheduledStripeRead} from '../server-preparation/ky-monitor-stripe-read.js';
const empty=kind=>({monitorComplete:true,hasMore:false,nextCursor:null,checked:0,[kind==='hold'?'issues':'items']:[],paymentAllowed:false});
const hold=(cursor='')=>cursor===''?{...empty('hold'),checked:10,hasMore:true,monitorComplete:false,nextCursor:'attempt10',issues:[{attemptId:'attempt01',reason:'renewal_hold_missing'}]}:
 {...empty('hold'),checked:1,issues:[{attemptId:'attempt11',reason:'checkout_recovery_required'}]};
const item=(reference,reason,state='submitted')=>({reference,reason,state});
test('complete scan covers all categories and pages, preserving only review items',async()=>{
 const calls=[];
 const r=await scanKyCommercialMonitor(async q=>{
  calls.push(q);assert.equal(q.action,'monitor');
  if(q.kind==='hold')return hold(q.cursor);
  if(q.kind==='renewal')return {...empty(q.kind),checked:2,items:[item('in_a','reconciled'),item('in_b','signed_payment_missing')]};
  if(q.kind==='refund')return {...empty(q.kind),checked:1,items:[item('review1','tax_report_review_required')]};
  return {...empty(q.kind),checked:1,items:[item('review2','reconciled_external_review','observed')]};
 });
 assert.deepEqual(calls.map(x=>[x.kind,x.cursor,x.limit]),[['hold','',10],['renewal','',50],['refund','',50],['observation','',50],['hold','attempt10',10]]);
 assert.deepEqual(r.categories,[{kind:'hold',checked:11,reviewCount:2},{kind:'renewal',checked:2,reviewCount:1},{kind:'refund',checked:1,reviewCount:1},{kind:'observation',checked:1,reviewCount:0}]);
 assert.deepEqual(r.reviews.map(x=>x.reference),['attempt01','attempt11','in_b','review1']);
 assert.equal(r.complete,true);assert.equal(r.paymentAllowed,false);
});
test('all four empty categories are required for a clean result',async()=>{
 const r=await scanKyCommercialMonitor(q=>empty(q.kind));assert.equal(r.pages,4);assert.equal(r.complete,true);assert.deepEqual(r.reviews,[]);
});
test('malformed or repeated cursors, ambiguous pages, and unknown classifications are never a clean scan',async()=>{
 for(const mutation of [
  p=>({...p,paymentAllowed:true}),p=>({...p,monitorComplete:true}),p=>({...p,nextCursor:null}),
  p=>({...p,checked:9}),p=>({...p,issues:[{attemptId:'attempt11',reason:'renewal_hold_missing'}]}),
  p=>({...p,issues:[{attemptId:'attempt01',reason:'arbitrary_text'}]}),
  p=>({...p,issues:[{attemptId:'attempt01',reason:'renewal_hold_missing',private:'not allowed'}]}),
  p=>({...p,unexpected:true})
 ]){
  const r=await scanKyCommercialMonitor(q=>q.kind==='hold'?mutation(hold()):empty(q.kind));
  assert.deepEqual(r,{complete:false,reason:'invalid_page',pages:1,paymentAllowed:false});
 }
 const repeated=await scanKyCommercialMonitor(q=>q.kind==='hold'?hold():empty(q.kind));
 assert.deepEqual(repeated,{complete:false,reason:'invalid_page',pages:5,paymentAllowed:false});
 const incomplete=await scanKyCommercialMonitor(q=>q.kind==='renewal'?{...empty(q.kind),checked:1,items:[]}:empty(q.kind));
 assert.equal(incomplete.reason,'invalid_page');assert.equal(Object.hasOwn(incomplete,'reviews'),false);
});
test('auth failure, rate limiting and page budget clear partial evidence and never retry',async()=>{
 for(const [status,reason] of [[401,'access_denied'],[403,'access_denied'],[429,'rate_limited'],[503,'monitor_unavailable']]){
  let requests=0;
  const r=await scanKyCommercialMonitor(q=>{requests++;if(q.kind==='hold')return hold();throw Object.assign(Error('private response'),{status});});
  assert.deepEqual(r,{complete:false,reason,pages:2,paymentAllowed:false});assert.equal(requests,2);
 }
 const r=await scanKyCommercialMonitor(q=>q.kind==='hold'?hold():empty(q.kind),{maxPages:4});
 assert.deepEqual(r,{complete:false,reason:'scan_budget_reached',pages:4,paymentAllowed:false});
});

test('manual alert summary redacts all provider IDs, arbitrary text and partial evidence',async()=>{
 const reviewed=await scanKyCommercialMonitor(q=>q.kind==='hold'?{...empty(q.kind),checked:1,issues:[{attemptId:'private_attempt_123',reason:'renewal_hold_missing'}]}:q.kind==='renewal'?{...empty(q.kind),checked:1,items:[item('in_private_123','uncertain_never_retry','uncertain')]}:empty(q.kind));
 const text=formatKyMonitorAlert(reviewed);
 assert.match(text,/Severity: review required/);assert.match(text,/Checkout holds: 1 review item/);assert.match(text,/Renewal releases: 1 review item/);assert.doesNotMatch(text,/private|uncertain_never_retry|renewal_hold_missing/);
 const clean=await scanKyCommercialMonitor(q=>empty(q.kind));assert.match(formatKyMonitorAlert(clean),/Severity: no review items reported/);
 const failed=formatKyMonitorAlert(null);
 for(const bad of [null,{complete:false,reason:'private_123'}, {...reviewed,notes:'private_123'},{...reviewed,paymentAllowed:true},{...reviewed,reviews:[{...reviewed.reviews[0],reference:'private_123',reason:'unknown reason'}]},{...reviewed,categories:reviewed.categories.map(c=>({...c,reviewCount:999}))},{...reviewed,reviews:[...reviewed.reviews,reviewed.reviews[0]]}]){
  assert.equal(formatKyMonitorAlert(bad),failed);assert.doesNotMatch(formatKyMonitorAlert(bad),/private_123/);
 }
});


test('unverified provider read clears partial observations and cannot format as completed coverage',async()=>{
 const bad={...empty('hold'),checked:2,issues:[{attemptId:'fictional_a',reason:'renewal_hold_missing'},{attemptId:'fictional_b',reason:'provider_read_unverified'}]};
 let calls=0;
 const r=await scanKyCommercialMonitor(q=>{calls++;return q.kind==='hold'?bad:empty(q.kind)});
 assert.deepEqual(r,{complete:false,reason:'provider_read_unverified',pages:1,paymentAllowed:false});
 assert.equal(calls,1);
 assert.match(formatKyMonitorAlert(r),/incomplete or unverified/);
 assert.doesNotMatch(formatKyMonitorAlert(r),/fictional|Checkout holds:/);
 const reviewed=await scanKyCommercialMonitor(q=>q.kind==='hold'?{...empty('hold'),checked:1,issues:[bad.issues[0]]}:empty(q.kind));
 reviewed.reviews[0].reason='provider_read_unverified';
 assert.match(formatKyMonitorAlert(reviewed),/incomplete or unverified/);
});
const stripeOrigin='https://api.stripe.com/v1/';
const get={method:'GET',redirect:'manual'};
test('scheduled Stripe reader permits exact three resource types and at most twenty calls',async()=>{
 const calls=[];
 const guard=createKyScheduledStripeRead(async(url,options)=>{calls.push([url,options]);return Response.json({});});
 for(let i=0;i<20;i++)await guard.read(stripeOrigin+['account','checkout/sessions/cs_live_fictional','subscriptions/sub_fictional'][i%3],get);
 assert.equal(guard.failed(),false);
 await assert.rejects(guard.read(stripeOrigin+'account',get),/coverage unavailable/);
 await assert.rejects(guard.read(stripeOrigin+'account',get),/coverage unavailable/);
 assert.equal(guard.failed(),true);assert.equal(calls.length,20);
});
test('scheduled Stripe reader refuses unexpected destinations, methods and redirects without egress',async()=>{
 for(const [url,options] of [
  ['https://example.test/v1/account',get],[stripeOrigin+'invoices/in_fictional',get],
  [stripeOrigin+'account?expand=private',get],[stripeOrigin+'account#private',get],
  [stripeOrigin+'account/',get],[stripeOrigin+'account\n',get],[stripeOrigin+'checkout/sessions/cs_test_fictional',get],
  [stripeOrigin+'account',{...get,method:'POST'}],[stripeOrigin+'account',{...get,redirect:'follow'}],
  [stripeOrigin+'account',{...get,body:'fictional'}]
 ]){
  let calls=0;const guard=createKyScheduledStripeRead(async()=>{calls++;return Response.json({});});
  await assert.rejects(guard.read(url,options),/coverage unavailable/);
  await assert.rejects(guard.read(stripeOrigin+'account',get),/coverage unavailable/);
  assert.equal(guard.failed(),true);assert.equal(calls,0);
 }
});
test('scheduled Stripe reader latches unsuccessful, redirected or thrown responses',async()=>{
 for(const respond of [()=>Response.json({}, {status:429}),()=>Response.json({}, {status:403}),()=>({ok:true,redirected:true}),()=>{throw Error('fictional confidential error');}]){
  let calls=0;const guard=createKyScheduledStripeRead(async()=>{calls++;return respond();});
  await assert.rejects(guard.read(stripeOrigin+'account',get),/^Error: Scheduled Stripe coverage unavailable$/);
  await assert.rejects(guard.read(stripeOrigin+'account',get),/coverage unavailable/);
  assert.equal(guard.failed(),true);assert.equal(calls,1);
 }
});
