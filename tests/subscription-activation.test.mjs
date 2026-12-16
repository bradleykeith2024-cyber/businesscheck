import test from 'node:test';
import assert from 'node:assert/strict';
import {validateInitialSubscription} from '../server-preparation/subscription-activation.js';
const now=1800000000;
const policy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_test'}}};
const attempt={id:'attempt-1',workspace_id:'workspace-1',state:'open',plan_key:'professional',provider_price_id:'price_test',provider_session_id:'session-1',amount_minor:1500,created_at:now-120};
const snapshot={eventId:'event-1',checkoutId:'attempt-1',workspaceId:'workspace-1',sessionId:'session-1',customerId:'customer-1',subscriptionId:'subscription-1',paymentId:'payment-1',mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:true,priceId:'price_test',quantity:1,currency:'USD',interval:'month',amountPaidMinor:1500,paidAt:now-60,periodEnd:now+30*86400};
const check=(patch={},attemptPatch={},policyPatch={})=>validateInitialSubscription({attempt:{...attempt,...attemptPatch},snapshot:{...snapshot,...patch},policy:{...policy,...policyPatch},now});
test('verified initial payment matches the reserved checkout and approved subscription',()=>{
 const result=check();
 assert.equal(result.plan,'professional');
 assert.equal(result.amountMinor,1500);
 assert.equal(result.workspaceId,'workspace-1');
 assert.equal(result.paymentId,'payment-1');
 assert.equal(result.periodEnd,snapshot.periodEnd);
});
test('unpaid, inactive, trial, renewal and mismatched checkout snapshots cannot activate',()=>{
 for(const patch of [{paymentStatus:'unpaid'},{status:'trialing'},{status:'past_due'},{initialPayment:false},{mode:'payment'},{workspaceId:'other'},{checkoutId:'other'},{sessionId:'other'},{paymentId:''},{subscriptionId:'https://evil.test'}])assert.equal(check(patch),null);
 for(const state of ['creating','uncertain','completed','expired','failed'])assert.equal(check({},{state}),null);
});
test('unapproved plans, changed prices, incorrect amounts and invalid billing periods fail closed',()=>{
 for(const patch of [{priceId:'price_other'},{quantity:2},{amountPaidMinor:1499},{amountPaidMinor:1600},{currency:'EUR'},{interval:'year'},{paidAt:now+1},{paidAt:now-121},{periodEnd:now},{periodEnd:now+60*86400}])assert.equal(check(patch),null);
 assert.equal(check({},{plan_key:'free'}),null);
 assert.equal(check({},{},{enabled:false}),null);
 assert.equal(check({},{amount_minor:100}),null);
});
