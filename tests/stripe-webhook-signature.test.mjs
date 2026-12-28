import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifyStripeSandboxEvent,verifyStripeLiveEvent} from '../server-preparation/stripe-webhook-signature.js';
const now=1800000000,secret='whsec_example_sandbox_secret';
const event={id:'evt_example',object:'event',type:'checkout.session.completed',created:now,livemode:false,data:{object:{id:'cs_test_example'}}};
const encode=value=>new TextEncoder().encode(JSON.stringify(value));
const signature=(body,timestamp=now,key=secret)=>'t='+timestamp+',v1='+createHmac('sha256',key).update(String(timestamp)+'.').update(body).digest('hex');
const rawBody=encode(event);
const verify=(overrides={})=>verifyStripeSandboxEvent({rawBody,signature:signature(rawBody),secret,now,...overrides});
test('accepts authentic sandbox event and multiple signatures during secret rotation',async()=>{
 assert.deepEqual(await verify(),event);
 assert.deepEqual(await verify({signature:signature(rawBody)+',v1='+'0'.repeat(64)}),event);
});
test('rejects tampering, wrong signing key, duplicate timestamp and missing signature',async()=>{
 assert.equal(await verify({rawBody:encode({...event,type:'invoice.paid'})}),null);
 assert.equal(await verify({signature:signature(rawBody,now,'whsec_wrong')}),null);
 assert.equal(await verify({signature:signature(rawBody)+',t='+now}),null);
 assert.equal(await verify({signature:null}),null);
});
test('rejects stale and future webhook signatures outside tolerance',async()=>{
 for(const t of [now-301,now+301])assert.equal(await verify({signature:signature(rawBody,t)}),null);
});
test('rejects authentic but live-mode or connected-account events',async()=>{
 for(const change of [{livemode:true},{account:'acct_other'},{context:'acct_other'}]){
  const body=encode({...event,...change});
  assert.equal(await verify({rawBody:body,signature:signature(body)}),null);
 }
});

test('authentic live self-account events only, with their own signing secret',async()=>{
 const liveSecret='whsec_fictional_live_secret',live={...event,livemode:true,data:{object:{id:'cs_live_example'}}};
 const check=(value,key=liveSecret,timestamp=now)=>{const rawBody=encode(value);return verifyStripeLiveEvent({rawBody,signature:signature(rawBody,timestamp,key),secret:liveSecret,now});};
 assert.deepEqual(await check(live),live);
 for(const value of [event,{...live,account:'acct_foreign'},{...live,context:'acct_foreign'},{...live,created:now+301}])assert.equal(await check(value),null);
 assert.equal(await check(live,secret),null);assert.equal(await check(live,liveSecret,now-301),null);
 const body=encode(live);assert.equal(await verifyStripeSandboxEvent({rawBody:body,signature:signature(body,now,liveSecret),secret:liveSecret,now}),null);
});
