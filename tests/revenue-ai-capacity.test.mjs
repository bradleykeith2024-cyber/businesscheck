import test from 'node:test';
import assert from 'node:assert/strict';
import {planRevenueCapacity, planContinuity, rehearseContinuity} from '../server-preparation/revenue-ai-capacity.js';

const now = Date.parse('2026-12-26T12:00:00Z') / 1000;
const verified = Object.fromEntries(['providerSettlement','refundWindowAndDisputes',
  'reserveReleaseReconciliation','operatingBankBalance','expenseAndTaxProvision',
  'ownerApproval'].map(k=>[k,true]));
const snapshot = {currency:'USD', period:'2026-12', asOf:now-1, expiresAt:now+60,
  verified, releasedPrincipalMicros:10000, feesMicros:1000, taxesMicros:2000,
  expensesMicros:1000, disputeBufferMicros:1000, operatingCashAvailableMicros:4000,
  approvedAdditionalCeilingMicros:3000};
const capacity = planRevenueCapacity(snapshot, now);
const route = (id,maxCostMicros,task='simple') => ({id,maxCostMicros,task,
  approved:true,costVerified:true,maxInputTokens:100,maxOutputTokens:100});
const input = {task:'simple',optIn:true,capacity,routes:[route('b',1500),route('a',1000)]};

test('capacity is limited by released net principal, independently available cash and owner cap',()=>{
  assert.deepEqual(capacity,{eligible:true,additionalCeilingMicros:3000});
  assert.equal(planRevenueCapacity({...snapshot,approvedAdditionalCeilingMicros:9000},now).additionalCeilingMicros,4000);
  assert.equal(planRevenueCapacity({...snapshot,operatingCashAvailableMicros:9000,approvedAdditionalCeilingMicros:9000},now).additionalCeilingMicros,5000);
  assert.equal(planRevenueCapacity({...snapshot,expensesMicros:Number.MAX_SAFE_INTEGER},now).additionalCeilingMicros,0);
});
test('held, expired-window-only, tips and other currencies cannot supply capacity',()=>{
  assert.equal(planRevenueCapacity({...snapshot,releasedPrincipalMicros:0,heldMinor:999999,awaitingSettlementMinor:999999,tipsMicros:999999},now).additionalCeilingMicros,0);
  for(const patch of [{currency:'EUR'},{period:'2026-11'},{expiresAt:now},{asOf:now+1},{releasedPrincipalMicros:-1},{feesMicros:0.1},{taxesMicros:undefined}])
    assert.deepEqual(planRevenueCapacity({...snapshot,...patch},now),{eligible:false,additionalCeilingMicros:0});
  for(const key of Object.keys(verified))
    assert.equal(planRevenueCapacity({...snapshot,verified:{...verified,[key]:false}},now).eligible,false);
  assert.equal(planRevenueCapacity(null,now).eligible,false);
});
test('route plan is opt-in, task-specific, bounded and uses verified approvals only',()=>{
  assert.deepEqual(planContinuity(input).routes.map(r=>r.id),['a','b']);
  assert.equal(planContinuity({...input,optIn:false}).kind,'local-alternative');
  assert.equal(planContinuity({...input,task:'complex'}).kind,'local-alternative');
  assert.equal(planContinuity({...input,task:'deterministic'}).reason,'deterministic-tool');
  assert.equal(planContinuity({...input,routes:[route('a',2000),route('b',2000)]}).routes.length,1);
  assert.equal(planContinuity({...input,routes:[route('a',1),route('a',2)]}).kind,'local-alternative');
  for(const patch of [{approved:false},{costVerified:false},{maxOutputTokens:0},{maxCostMicros:0},{maxCostMicros:3001}])
    assert.equal(planContinuity({...input,routes:[{...route('a',100),...patch}]}).kind,'local-alternative');
});
test('each fallback is separately reserved; mock result never claims real AI',async()=>{
  const calls=[];
  const result=await rehearseContinuity(input,{
    reserveMock:async r=>{calls.push('reserve:'+r.id);return true;},
    providerMock:async r=>{calls.push('provider:'+r.id);return r.id==='a'?{status:'not-dispatched'}:{status:'ok',text:'fictional draft'};}
  });
  assert.deepEqual(calls,['reserve:a','provider:a','reserve:b','provider:b']);
  assert.deepEqual(result,{kind:'mock-response',aiGenerated:false,routeId:'b',text:'fictional draft'});
});
test('reservation denial, ambiguous response, throw and local tasks never dispatch unreserved or retry',async()=>{
  for(const scenario of ['denied','second-denied','ambiguous','throw','local','bad-text']){
    let reserves=0,providers=0;
    const result=await rehearseContinuity(scenario==='local'?{...input,task:'deterministic'}:input,{
      reserveMock:async()=>{reserves++;return scenario!=='denied' && !(scenario==='second-denied'&&reserves===2);},
      providerMock:async()=>{providers++;if(scenario==='throw')throw Error('timeout');
        if(scenario==='ambiguous')return {status:'unknown'};
        if(scenario==='bad-text')return {status:'ok',text:' '};
        return {status:'not-dispatched'};}
    });
    assert.equal(result.kind,'local-alternative');
    assert.equal(result.aiGenerated,false);
    assert.equal(providers,['denied','local'].includes(scenario)?0:1);
    assert.equal(reserves,scenario==='local'?0:scenario==='second-denied'?2:1);
  }
});
