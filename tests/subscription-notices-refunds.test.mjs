import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSubscriptionNotice} from '../server-preparation/subscription-notices.js';
import {refundReview} from '../server-preparation/refund-policy.js';
const now=1800000000;
const billing={workspace_id:'w1',provider_customer_id:'cus1',provider_subscription_id:'sub1',status:'active',period_end:now+86400};
const snapshot={eventId:'evt1',workspaceId:'w1',customerId:'cus1',subscriptionId:'sub1',kind:'payment_failed',status:'past_due',paymentStatus:'failed',observedAt:now,paidPeriodEnd:billing.period_end};
const check=(patch={},b={})=>validateSubscriptionNotice({billing:{...billing,...b},snapshot:{...snapshot,...patch},now});
test('failed payment and scheduled cancellation do not shorten the paid period',()=>{
 assert.equal(check().paidPeriodEnd,billing.period_end);
 assert.equal(check({kind:'cancel_scheduled',status:'active',cancelAtPeriodEnd:true}).kind,'cancel_scheduled');
 assert.equal(check({kind:'cancel_reversed',status:'active',cancelAtPeriodEnd:false}).kind,'cancel_reversed');
 assert.equal(check({kind:'ended',status:'cancelled'}),null);
 assert.equal(check({kind:'ended',status:'cancelled',paidPeriodEnd:now},{period_end:now}).kind,'ended');
});
test('wrong subscription, inconsistent cancellation or unverified failure is rejected',()=>{
 for(const patch of [{workspaceId:'w2'},{customerId:'cus2'},{subscriptionId:'sub2'},{paidPeriodEnd:now},{observedAt:now+1},{paymentStatus:'paid'},{kind:'cancel_scheduled',status:'active',cancelAtPeriodEnd:false},{kind:'cancel_reversed',status:'active',cancelAtPeriodEnd:true}])assert.equal(check(patch),null);
});
const request={category:'satisfaction',initialPaymentAt:'2026-12-01T00:00:00Z',requestedAt:'2026-12-15T00:00:00Z',priorCompletedSatisfactionRefunds:0};
test('14-day guarantee includes exact boundary and requires manual approval',()=>{
 assert.deepEqual(refundReview(request),{review:'within_guarantee',proposedRestriction:'paid_cooldown_two_months',manualApproval:true});
 assert.equal(refundReview({...request,requestedAt:'2026-12-15T00:00:01Z'}).review,'outside_guarantee');
 assert.equal(refundReview({...request,priorCompletedSatisfactionRefunds:1}).proposedRestriction,'permanent');
});
test('billing errors and legal refunds do not count as satisfaction abuse',()=>{
 for(const category of ['billing_error','legal','other','suspected_abuse'])assert.deepEqual(refundReview({...request,category}),{review:'individual',proposedRestriction:'none',manualApproval:true});
 assert.equal(refundReview({...request,confirmedFraud:true}).manualApproval,true);
});
