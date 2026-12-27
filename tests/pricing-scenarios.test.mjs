import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {comparePlanScenarios,comparePortfolioScenarios} from '../server-preparation/pricing-scenarios.js';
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

test('mixed free and paid cohorts distinguish projected contribution from unrestricted cash',()=>{
 const cohorts=[
  {plan:'free',workspaces:10,scenario},
  {plan:'professional',workspaces:1,scenario},
  {plan:'professional',workspaces:2,scenario:{...scenario,releasedPrincipalBps:10000}}
 ];
 const portfolio=comparePortfolioScenarios(pricing,cohorts);
 assert.equal(portfolio.totalWorkspaces,13);
 assert.equal(portfolio.freeWorkspaces,10);
 assert.equal(portfolio.freeCostMicros,25700000);
 assert.equal(portfolio.paidCostMicros,11850000);
 assert.equal(portfolio.grossMicros,45000000);
 assert.equal(portfolio.modeledHeldMicros,15000000);
 assert.equal(portfolio.modeledReleasedMicros,30000000);
 assert.equal(portfolio.totalCostMicros,37550000);
 assert.equal(portfolio.paidContributionMicros,33150000);
 assert.equal(portfolio.hypotheticalContributionMicros,7450000);
 assert.equal(portfolio.hypotheticalCashAfterHoldsMicros,-7550000);
 assert.equal(portfolio.hypotheticalOutsideCashNeededMicros,7550000);
 assert.equal(portfolio.aiRequests,800);
 assert.equal(portfolio.searchRequests,120);
 assert.ok(portfolio.illustrativeOnly&&!portfolio.actualSettlementVerified&&!portfolio.spendingAuthorized&&!portfolio.enterpriseModeled);
 const allHeld=comparePortfolioScenarios(pricing,cohorts.map(c=>({...c,scenario})));
 assert.equal(allHeld.hypotheticalOutsideCashNeededMicros,37550000);
 const released=comparePortfolioScenarios(pricing,cohorts.map(c=>({...c,scenario:{...scenario,releasedPrincipalBps:10000}})));
 assert.equal(released.hypotheticalOutsideCashNeededMicros,0);
 assert.equal(released.hypotheticalCashAfterHoldsMicros,7450000);
});
test('portfolio rejects unpriced enterprise, invalid cohort inputs and unsafe products or aggregates',()=>{
 const cohort={plan:'business_plus',workspaces:1,scenario};
 for(const invalid of [null,[],[null],[{...cohort,plan:'enterprise'}],[{...cohort,workspaces:0}],[{...cohort,workspaces:1.5}],[{...cohort,scenario:null}],Array(101).fill(cohort)])
  assert.throws(()=>comparePortfolioScenarios(pricing,invalid));
 const expensive={...cohort,workspaces:100000,scenario:{...scenario,aiUnitMicros:1000000000,searchUnitMicros:1000000000}};
 assert.throws(()=>comparePortfolioScenarios(pricing,[expensive]));
 const smaller={...expensive,workspaces:5000};
 assert.doesNotThrow(()=>comparePortfolioScenarios(pricing,[smaller]));
 assert.throws(()=>comparePortfolioScenarios(pricing,[smaller,smaller]));
});
