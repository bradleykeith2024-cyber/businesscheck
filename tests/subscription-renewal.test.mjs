import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRenewal} from '../server-preparation/subscription-renewal.js';
const now=1800000000;
const billing={workspace_id:'w1',provider_customer_id:'cus1',provider_subscription_id:'sub1',plan_key:'professional',status:'active',period_end:now,provider_price_id:'price1',amount_minor:1500};
const snapshot={eventId:'evt2',paymentId:'pay2',workspaceId:'w1',customerId:'cus1',subscriptionId:'sub1',status:'active',paymentStatus:'paid',mode:'subscription',initialPayment:false,currency:'USD',interval:'month',quantity:1,priceId:'price1',amountPaidMinor:1500,periodStart:now,periodEnd:now+30*86400,paidAt:now};
const check=(patch={},b={})=>validateRenewal({billing:{...billing,...b},snapshot:{...snapshot,...patch},now});
test('verified consecutive monthly renewal extends the existing plan',()=>{
 const result=check();assert.equal(result.periodEnd,snapshot.periodEnd);assert.equal(result.previousEnd,now);assert.equal(result.amountMinor,1500);assert.equal(result.plan,'professional');
});
test('unpaid, wrong-account, wrong-price and nonrenewal snapshots are rejected',()=>{
 for(const patch of [{paymentStatus:'unpaid'},{status:'past_due'},{initialPayment:true},{workspaceId:'w2'},{customerId:'cus2'},{subscriptionId:'sub2'},{priceId:'price2'},{amountPaidMinor:1499},{currency:'EUR'},{quantity:2},{interval:'year'},{mode:'payment'}])assert.equal(check(patch),null);
 assert.equal(check({},{status:'cancelled'}),null);
});
test('stale or skipped billing periods and future payment dates are rejected',()=>{
 for(const patch of [{periodStart:now-30*86400},{periodStart:now+86400},{periodEnd:now+60*86400},{periodEnd:now},{paidAt:now+1},{paidAt:now-8*86400}])assert.equal(check(patch),null);
});
