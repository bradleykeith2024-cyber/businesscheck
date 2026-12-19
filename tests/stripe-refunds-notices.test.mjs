import test from 'node:test';
import assert from 'node:assert/strict';
import {readStripeSatisfactionRefund} from '../server-preparation/stripe-refunds.js';
import {readStripeNotice} from '../server-preparation/stripe-subscription-notices.js';
const secret='sk_test_example',now=1800000000;
function refundFixture(){
 const record={id:'review1',status:'approved',reason_category:'satisfaction',workspace_id:'w1',approved_at:now-10,customer_id:'cus_1',subscription_id:'sub_1',gross_minor:1500,prior_completed_at:null};
 const objects={
 '/v1/refunds/re_1':{id:'re_1',object:'refund',status:'succeeded',currency:'usd',payment_intent:'pi_1',charge:'ch_1',amount:1500,created:now-5},
 '/v1/payment_intents/pi_1':{id:'pi_1',object:'payment_intent',livemode:false,status:'succeeded',customer:'cus_1',currency:'usd',amount_received:1500,latest_charge:'ch_1'},
 '/v1/charges/ch_1':{id:'ch_1',object:'charge',livemode:false,customer:'cus_1',payment_intent:'pi_1',currency:'usd',amount_captured:1500,refunded:true,amount_refunded:1500,disputed:false},
 '/v1/subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:false,status:'canceled',customer:'cus_1',metadata:{workspace_id:'w1',purpose:'subscription'}}
 };
 const event={id:'evt_refund',livemode:false,type:'refund.updated',created:now,data:{object:{id:'re_1',status:'succeeded'}}};
 const db={prepare(){return {bind(id){assert.equal(id,'pi_1');return {first:async()=>record};}};}};
 const fetcher=async(url,options)=>{assert.equal(options.headers.Authorization,'Bearer '+secret);assert.ok(objects[new URL(url).pathname]);return Response.json(objects[new URL(url).pathname]);};
 return {record,objects,event,read:()=>readStripeSatisfactionRefund({event,db,secret,fetcher})};
}
test('approved full refund requires verified cancelled subscription and matching payment',async()=>{
 const f=refundFixture(),s=await f.read();assert.equal(s.refundId,'re_1');assert.equal(s.refundedMinor,1500);assert.equal(s.subscriptionStatus,'cancelled');assert.equal(s.completedAt,now);
 f.record.status='completed';f.record.prior_completed_at=now-1;assert.equal((await f.read()).completedAt,now-1);
});
test('refund verification rejects unapproved, partial, disputed and mismatched payments',async()=>{
 for(const [path,patch] of [['/v1/refunds/re_1',{amount:1499}],['/v1/refunds/re_1',{created:now-11}],['/v1/refunds/re_1',{status:'pending'}],['/v1/charges/ch_1',{disputed:true}],['/v1/charges/ch_1',{amount_refunded:1499}],['/v1/payment_intents/pi_1',{livemode:true}],['/v1/subscriptions/sub_1',{status:'active'}],['/v1/subscriptions/sub_1',{customer:'cus_other'}]]){
  const f=refundFixture();Object.assign(f.objects[path],patch);assert.equal(await f.read(),null);
 }
 for(const patch of [{status:'pending'},{reason_category:'billing_error'}]){const f=refundFixture();Object.assign(f.record,patch);assert.equal(await f.read(),null);}
});
function noticeFixture(){
 const billing={workspace_id:'11111111-2222-4333-8444-555555555555',provider_customer_id:'cus_1',provider_subscription_id:'sub_1',period_end:now+100};
 const objects={
 '/v1/subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:false,status:'active',customer:'cus_1',latest_invoice:'in_1',cancel_at_period_end:true,metadata:{workspace_id:'11111111-2222-4333-8444-555555555555',checkout_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',purpose:'subscription'}},
 '/v1/invoices/in_1':{id:'in_1',object:'invoice',livemode:false,customer:'cus_1',billing_reason:'subscription_cycle',status:'open',attempted:true,amount_remaining:1500,parent:{type:'subscription_details',subscription_details:{subscription:'sub_1'}}}
 };
 const event={id:'evt_notice',livemode:false,type:'customer.subscription.updated',created:now,data:{object:{id:'sub_1',cancel_at_period_end:true},previous_attributes:{cancel_at_period_end:false}}};
 const db={prepare(){return {bind(id){assert.equal(id,'sub_1');return {first:async()=>billing};}};}};
 const fetcher=async url=>{assert.ok(objects[new URL(url).pathname]);return Response.json(objects[new URL(url).pathname]);};
 return {billing,objects,event,read:()=>readStripeNotice({event,db,secret,fetcher})};
}
test('scheduled cancellation and reversal preserve the verified paid period',async()=>{
 const f=noticeFixture(),s=await f.read();assert.equal(s.kind,'cancel_scheduled');assert.equal(s.paidPeriodEnd,now+100);
 f.event.data.previous_attributes.cancel_at_period_end=true;f.event.data.object.cancel_at_period_end=false;f.objects['/v1/subscriptions/sub_1'].cancel_at_period_end=false;
 assert.equal((await f.read()).kind,'cancel_reversed');
 f.event.data.previous_attributes={};assert.deepEqual(await f.read(),{ignored:true});
});
test('normal subscription ending cannot be accepted before the verified paid period',async()=>{
 const f=noticeFixture();f.event.type='customer.subscription.deleted';Object.assign(f.objects['/v1/subscriptions/sub_1'],{status:'canceled',ended_at:now});
 assert.equal(await f.read(),null);f.billing.period_end=now;assert.equal((await f.read()).kind,'ended');
 f.objects['/v1/subscriptions/sub_1'].customer='cus_other';assert.equal(await f.read(),null);
});
test('failed renewal records a notice without reducing paid access',async()=>{
 const f=noticeFixture();f.event.type='invoice.payment_failed';f.event.data.object.id='in_1';f.objects['/v1/subscriptions/sub_1'].status='past_due';
 const s=await f.read();assert.equal(s.kind,'payment_failed');assert.equal(s.paidPeriodEnd,now+100);assert.equal(s.paymentStatus,'failed');
 f.objects['/v1/invoices/in_1'].status='paid';assert.equal(await f.read(),null);
});

test('subscription notices reject malformed local IDs without loosening Stripe IDs',async()=>{
 for(const metadata of [{workspace_id:'w/other'},{checkout_id:'bad space'},{checkout_id:''},{checkout_id:'x'.repeat(129)}]){
  const f=noticeFixture();Object.assign(f.objects['/v1/subscriptions/sub_1'].metadata,metadata);assert.equal(await f.read(),null);
 }
 const f=noticeFixture();f.event.data.object.id='sub_bad-id';assert.equal(await f.read(),null);
});
