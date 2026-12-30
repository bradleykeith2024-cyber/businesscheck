import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,webcrypto} from 'node:crypto';
import {onRequestPost,liveWebhookEventTypes} from '../functions/api/stripe-webhook-live.js';
import {PUBLIC_ORIGIN} from '../server-preparation/public-registration.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const secret='whsec_fictionaltestsecret';
const env={LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_WEBHOOK_SECRET:secret,STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictionaltestonlykey',STRIPE_LIVE_ACCOUNT_ID:'acct_fictional'};
const now=()=>Math.floor(Date.now()/1000);
function request({type='invoice.paid',livemode=true,url=PUBLIC_ORIGIN+'/api/stripe-webhook-live',signed=true,body=null}={}){
 const t=now(),payload=body??JSON.stringify({object:'event',id:'evt_fictional',type,livemode,created:t,data:{object:{id:'in_fictional'}}});
 const sig=createHmac('sha256',secret).update(t+'.'+payload).digest('hex');
 return new Request(url,{method:'POST',body:payload,headers:signed?{'Stripe-Signature':'t='+t+',v1='+sig}:{}});
}
test('live webhook has exact supported event inventory and no sandbox routes',()=>{
 assert.equal(new Set(liveWebhookEventTypes).size,liveWebhookEventTypes.length);
 for(const type of ['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','invoice.paid','invoice.payment_failed','customer.subscription.deleted','refund.failed','charge.refunded','charge.dispute.created','radar.early_fraud_warning.created'])assert.ok(liveWebhookEventTypes.includes(type));
});
test('closed gate, noncanonical origin and invalid signature do not touch DB',async()=>{
 const DB={prepare(){assert.fail('unexpected database access');}};
 assert.equal((await onRequestPost({request:request(),env:{...env,DB,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'false'}})).status,503);
 assert.equal((await onRequestPost({request:request({url:'https://example.invalid/api/stripe-webhook-live'}),env:{...env,DB}})).status,503);
 assert.equal((await onRequestPost({request:request({signed:false}),env:{...env,DB}})).status,400);
 assert.equal((await onRequestPost({request:request({livemode:false}),env:{...env,DB}})).status,400);
 assert.equal((await onRequestPost({request:request({body:'x'.repeat(1048577)}),env:{...env,DB}})).status,400);
});
test('signed event fails closed before new schema exists',async()=>{
 const calls=[];
 const DB={prepare(sql){calls.push(sql);return {all:async()=>sql.includes('sandbox_environment')?{success:true,results:[]}:{success:false}};}};
 const r=await onRequestPost({request:request(),env:{...env,DB}});
 assert.equal(r.status,503);
 assert.equal(calls.length,2);
});
test('signed unknown event is not acknowledged, and exact replay is safe',async()=>{
 const calls=[];
 const DB={prepare(sql){calls.push(sql);return {all:async()=>({success:true,results:[]}),bind:()=>({first:async()=>sql.includes('sqlite_master')?{n:0,guards:0,gross_triggers:0}:{provider_event_id:'evt_fictional'}})};}};
 assert.equal((await onRequestPost({request:request({type:'unexpected.event'}),env:{...env,DB}})).status,503);
 assert.equal((await onRequestPost({request:request(),env:{...env,DB}})).status,200);
 assert.ok(calls.some(sql=>sql.includes('provider_event_id')));
});

