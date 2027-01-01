import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewRollingRefundReserve as review} from '../server-preparation/rolling-refund-reserve-review.js';
import {REFUND_RESERVE_SECONDS as hold} from '../server-preparation/live-refund-reserve.js';
const now=1800000000,day=86400;
function item(id='1',age=14*day,overrides={}){
 const paymentId='pi_fixture_'+id,grossMinor=2014;
 return {paymentId,kind:'initial',currency:'USD',mode:'sandbox',grossMinor,refundedMinor:0,
  taxRemainingMinor:114,priorReleasedMinor:0,paidAt:now-age,
  riskObservedAt:now,hasUnresolvedRefund:false,hasUnresolvedRisk:false,
  captureEvidenceVerified:true,fullyReconciled:true,
  settlement:{paymentId,mode:'sandbox',balanceTransactionId:'txn_fixture_'+id,status:'available',grossMinor,
    feeMinor:89,netMinor:1925,availableOn:now-age,observedAt:now},...overrides};
}
function account(payments,overrides={}){
 return {now,observedAt:now,manualPayoutsVerified:true,coverageComplete:true,
  ledgerReconciled:true,mode:'sandbox',accountModeVerified:true,availableBalanceMinor:10000,otherObligationsMinor:0,
  liquidityBufferMinor:200,currency:'USD',payments,...overrides};
}
test('hold each capture for exactly 336 hours including renewal, no early release',()=>{
 for(const age of [0,13*day,hold-1]){
  const r=review(account([item('1',age)]));assert.equal(r.grossHoldMinor,2014);
  assert.equal(r.reviewCeilingMinor,0);assert.equal(r.additionalTaxHoldMinor,0);
 }
 const r=review(account([item(),item('2',hold-1,{kind:'renewal'})]));
 assert.equal(r.grossHoldMinor,2014);assert.equal(r.additionalTaxHoldMinor,114);
 assert.equal(r.reviewCeilingMinor,1811);assert.equal(r.verifiedSpendableMinor,0);
});
test('staggered KY plan payments protect remaining gross, matured tax and liquidity',()=>{
 const p=item('2',day,{grossMinor:5194,taxRemainingMinor:294});
 p.settlement={...p.settlement,grossMinor:5194,feeMinor:181,netMinor:5013};
 const r=review(account([item(),p],{availableBalanceMinor:6938}));
 assert.equal(r.grossHoldMinor,5194);assert.equal(r.protectedMinor,5508);
 assert.equal(r.reviewCeilingMinor,1430);
});
test('balance shortfall including Stripe fee stops release',()=>{
 const r=review(account([item('1',day)],{availableBalanceMinor:1925,liquidityBufferMinor:0}));
 assert.equal(r.reason,'reserve_shortfall');assert.equal(r.reserveShortfallMinor,89);
 assert.equal(r.reviewCeilingMinor,0);
});
test('pending, absent settlement, missing risk evidence or unresolved risk/refund never releases',()=>{
 for(const p of [item('1',hold,{settlement:null}),item('1',hold,{hasUnresolvedRefund:true}),
  item('1',hold,{hasUnresolvedRisk:true})]){
  assert.equal(review(account([p])).reviewCeilingMinor,0);
 }
 const pending=item();pending.settlement.status='pending';pending.settlement.availableOn=now+day;
 assert.equal(review(account([pending])).reviewCeilingMinor,0);
 const p=item();delete p.hasUnresolvedRisk;assert.equal(review(account([p])).reviewReady,false);
});
test('partial and full refunds require conservative review; no duplicate tax liability',()=>{
 const p=item('1',hold,{refundedMinor:500,taxRemainingMinor:85});
 const r=review(account([p]));assert.equal(r.grossHoldMinor,1514);
 assert.equal(r.additionalTaxHoldMinor,0);assert.equal(r.reviewCeilingMinor,0);
 const full=review(account([item('1',hold,{refundedMinor:2014,taxRemainingMinor:0})]));
 assert.equal(full.grossHoldMinor,0);assert.equal(full.reviewCeilingMinor,0);
});
test('historical payouts excluded and new disputes re-establish gross hold',()=>{
 const p=item('1',hold,{priorReleasedMinor:1000});
 assert.equal(review(account([p])).reviewCeilingMinor,811);
 p.hasUnresolvedRisk=true;assert.equal(review(account([p])).grossHoldMinor,2014);
 assert.equal(review(account([p])).reviewCeilingMinor,0);
});
test('unsettled payout obligations reduce headroom; never return a payout instruction',()=>{
 const r=review(account([item()],{availableBalanceMinor:1925,otherObligationsMinor:400}));
 assert.equal(r.reviewCeilingMinor,1211);assert.equal(r.verifiedSpendableMinor,0);
});
test('duplicate or out-of-order evidence, missing coverage, stale snapshot and currency fail closed',()=>{
 const a=item(), b=item('2');b.settlement.balanceTransactionId=a.settlement.balanceTransactionId;
 for(const x of [
  account([a,a]),account([a,b]),account([item('1',hold,{riskObservedAt:now-901})]),
  account([item()],{observedAt:now-901}),account([item()],{manualPayoutsVerified:false}),
  account([item()],{coverageComplete:false}),account([item()],{ledgerReconciled:false}),
  account([item()],{currency:'EUR'}),account([item()],{availableBalanceMinor:-1})
 ]){const r=review(x);assert.equal(r.reviewReady,false);assert.equal(r.reviewCeilingMinor,0)}
 const c=item();c.settlement.observedAt=c.paidAt-1;
 assert.equal(review(account([c])).reviewReady,false);
});
test('inconsistent settlement, prior payout and unverified capture fail closed',()=>{
 const p=item();p.settlement.netMinor++;
 for(const x of [p,item('1',hold,{priorReleasedMinor:2000}),item('1',hold,{captureEvidenceVerified:false})]){
  assert.equal(review(account([x])).reviewReady,false);
 }
});

test('live and sandbox evidence cannot be mixed; mode must be explicitly verified',()=>{
 const p=item();assert.equal(review(account([p])).mode,'sandbox');
 assert.equal(review(account([p],{mode:'live'})).reviewReady,false);
 assert.equal(review(account([p],{accountModeVerified:false})).reviewReady,false);
 p.mode='live';assert.equal(review(account([p],{mode:'live'})).reviewReady,false);
 p.settlement.mode='live';assert.equal(review(account([p],{mode:'live'})).mode,'live');
});
