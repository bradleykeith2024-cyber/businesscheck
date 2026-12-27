import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {comparePlanScenarios} from '../server-preparation/pricing-scenarios.js';
const pricing=JSON.parse(readFileSync(new URL('../server-preparation/pricing.json',import.meta.url),'utf8'));
const scenario={aiUnitMicros:2000,searchUnitMicros:10000,paymentFeeBps:300,paymentFixedMicros:300000,operatingCostMicros:2000000,taxProvisionMicros:0,disputeBufferMicros:500000,aiUseBps:10000,searchUseBps:10000,releasedPrincipalBps:0};
test('model full utilization against unchanged plan rates and reserved principal',()=>{
 const result=comparePlanScenarios(pricing,scenario),rows=result.rows;
 assert.deepEqual(rows.slice(0,4).map(r=>r.priceMinor),[0,1500,3900,7900]);
 assert.deepEqual(rows.slice(0,4).map(r=>r.aiRequests),[20,200,500,1000]);
 assert.deepEqual(rows.slice(0,4).map(r=>r.searchRequests),[3,30,100,200]);
 const professional=rows[1];
 assert.equal(professional.modeledHeldMicros,15000000);
 assert.equal(professional.modeledReleasedMicros,0);
 assert.equal(professional.totalCostMicros,3950000);
 assert.equal(professional.hypotheticalContributionMicros,11050000);
 assert.equal(professional.hypotheticalOutsideCashNeededMicros,3950000);
 assert.equal(rows[0].hypotheticalContributionMicros,-2570000);
 assert.deepEqual(rows[4],{plan:'enterprise',customQuote:true});
 assert.ok(result.illustrativeOnly&&!result.actualSettlementVerified&&!result.spendingAuthorized);
 assert.ok(rows.slice(0,4).every(r=>r.capacityAuthorized===false));
});
test('release and utilization scenarios do not authorize spending or double count search AI',()=>{
 const result=comparePlanScenarios(pricing,{...scenario,releasedPrincipalBps:10000,aiUseBps:500,searchUseBps:10000});
 const row=result.rows[1];assert.equal(row.aiRequests,10);assert.equal(row.searchRequests,10);
 assert.equal(row.modeledHeldMicros,0);assert.equal(row.hypotheticalCashAfterHoldsMicros,row.hypotheticalContributionMicros);
 assert.equal(row.capacityAuthorized,false);assert.equal(result.spendingAuthorized,false);
});
test('invalid or missing assumptions and unreviewed provider or currency inputs fail closed',()=>{
 for(const patch of [{aiUnitMicros:-1},{releasedPrincipalBps:10001},{searchUseBps:null},{paymentFeeBps:1.5},{operatingCostMicros:Infinity}])
  assert.throws(()=>comparePlanScenarios(pricing,{...scenario,...patch}));
 assert.throws(()=>comparePlanScenarios({...pricing,currency:'EUR'},scenario));
 assert.throws(()=>comparePlanScenarios({...pricing,usageLimits:{...pricing.usageLimits,searchAlsoUsesAIRequest:false}},scenario));
});
