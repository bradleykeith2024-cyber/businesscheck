import test from 'node:test';
import assert from 'node:assert/strict';
import {validTipAmount,reserveTip,validateTipCompletion} from '../server-preparation/voluntary-tips.js';
const now=1800000000;
const attempt={id:'tip1',workspace_id:'w1',state:'open',provider_session_id:'session1',amount_minor:500,created_at:now-10};
const snapshot={attemptId:'tip1',sessionId:'session1',workspaceId:'w1',eventId:'evt1',paymentId:'pay1',purpose:'tip',mode:'payment',paymentStatus:'paid',currency:'USD',amountMinor:500,paidAt:now};
test('tip amount is an integer within configured provisional bounds',()=>{
 for(const amount of [100,500,10000])assert.equal(validTipAmount(amount),true);
 for(const amount of [0,99,10001,100.5,'500',NaN])assert.equal(validTipAmount(amount),false);
});
test('no tip reservation without explicit opt-in and enabled feature',async()=>{
 const db={prepare(){assert.fail('Unexpected database query');}};
 const args={account:'a',workspace:'w1',amountMinor:500,consent:true,enabled:true,now,attemptId:'tip1'};
 for(const patch of [{consent:false},{consent:undefined},{enabled:false},{amountMinor:0}])assert.deepEqual(await reserveTip(db,{...args,...patch}),{allowed:false});
});
test('tip completion accepts only verified matching one-time payment',()=>{
 assert.equal(validateTipCompletion({attempt,snapshot,now}).amountMinor,500);
 for(const patch of [{purpose:'subscription'},{mode:'subscription'},{paymentStatus:'unpaid'},{workspaceId:'w2'},{sessionId:'other'},{amountMinor:501},{currency:'EUR'},{paidAt:now+1},{eventId:''}])assert.equal(validateTipCompletion({attempt,snapshot:{...snapshot,...patch},now}),null);
 assert.equal(validateTipCompletion({attempt:{...attempt,state:'completed'},snapshot,now}),null);
});
