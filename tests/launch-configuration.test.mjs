import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {launchConfiguration} from '../server-preparation/launch-configuration.js';
import {configuredCustomerAIPolicy} from '../server-preparation/customer-ai-policy.js';
import {stagingChecks} from '../functions/api/staging-readiness.js';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const pricing=JSON.parse(read('server-preparation/pricing.json'));
const example=JSON.parse(read('server-preparation/CUSTOMER_AI_POLICY.example.json'));
// This invented cap is for tests only. The example must remain invalid until
// the owner separately approves an actual platform spending estimate.
const approved={...example,platformCeiling:25000000};
const prices=['professional','business','business_plus'].map(k=>({plan:k,amountMinor:pricing.plans[k].priceMinor,providerPriceId:'price_test_'+k}));
const pilot={admissionEnabled:true,allowlistConfigured:true,invitedEmailCount:2,optionalServiceFlags:{customerAI:false,paymentSandbox:false,paymentWebhookReceipt:false}};
const env={CUSTOMER_AI_POLICY:JSON.stringify(approved),CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":5,"business_plus":20}',AI:{run(){throw Error('must not call provider');}},TAVILY_API_KEY:'private_test_search_key'};
test('owner-approved standard prices and allowances are consistent in the public schedule and example policy',()=>{
 assert.equal(pricing.checkoutEnabled,false);assert.equal(pricing.overageCharges,false);assert.equal(pricing.voluntaryTips,true);
 assert.equal(pricing.approvalScope,'launch_preparation');
 assert.deepEqual(pricing.usageLimits.plans,{free:{ai:20,search:3},professional:{ai:200,search:30},business:{ai:500,search:100},business_plus:{ai:1000,search:200}});
 assert.equal(pricing.usageLimits.scope,'workspace');assert.equal(pricing.usageLimits.searchAlsoUsesAIRequest,true);
 assert.equal(pricing.usageLimits.period,'calendar_month_utc');
 assert.equal(pricing.plans.enterprise.priceMinor,null);
 assert.equal(pricing.plans.enterprise.maxUsers,null);
 assert.equal(pricing.usageLimits.enterprise,'custom_quote');
 const html=read('membership-preview.html');
 for(const [key,title,price,seats] of [['free','Free',0,1],['professional','Professional',15,1],['business','Business',39,5],['business_plus','Business Plus',79,20]]){
  const entry=pricing.plans[key],allowance=pricing.usageLimits.plans[key];
  assert.equal(entry.priceMinor,price*100);assert.equal(entry.maxUsers,seats);
  assert.equal(example.plans[key].ai,allowance.ai);assert.equal(example.plans[key].search,allowance.search);
  assert.equal(example.plans[key].costMicros,allowance.ai*example.aiCostMicros+allowance.search*example.searchCostMicros);
  const card=html.split('<h2>'+title+'</h2>')[1].split('</article>')[0];
  assert.ok(card.includes('$'+price+'</strong>'));
  assert.ok(card.includes(allowance.ai.toLocaleString('en-US')+' AI requests'));
  assert.ok(card.includes(allowance.search.toLocaleString('en-US')+' web searches'));
 }
 assert.equal(configuredCustomerAIPolicy(JSON.stringify(example)),null);
 assert.match(html,/Checkout is not available yet/);
 assert.match(html,/web searches also use an AI request/);
});
test('complete matching local configuration is true only for diagnostic checks',()=>{
 const checks=launchConfiguration(env,prices,pilot);
 assert.ok(Object.values(checks).every(v=>v===true));
 assert.ok(Object.values(checks).every(v=>typeof v==='boolean'));
 assert.ok(!JSON.stringify(checks).includes('private_test_search_key'));
 assert.ok(!JSON.stringify(checks).includes('price_test_'));
 assert.ok(!Object.hasOwn(checks,'productionReady'));
});
test('sandbox fixtures can remain valid without matching approved commercial pricing',()=>{
 const fixture=[{...prices[0],amountMinor:100}];
 const checks=launchConfiguration(env,fixture,pilot);
 assert.equal(checks.standardTestPricesConfigured,false);
 assert.equal(checks.testPricesMatchLaunchSchedule,false);
 const all=launchConfiguration(env,[{...prices[0],amountMinor:100},...prices.slice(1)],pilot);
 assert.equal(all.standardTestPricesConfigured,true);
 assert.equal(all.testPricesMatchLaunchSchedule,false);
});
test('missing, malformed, incomplete and mismatched allowance policies stay visibly incomplete',()=>{
 for(const raw of [undefined,'private invalid policy',JSON.stringify(example),JSON.stringify({...approved,plans:{free:approved.plans.free}})]){
  const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:raw},prices,pilot);
  assert.equal(checks.standardAllowancesMatchSchedule,false);
  assert.equal(checks.workspaceBudgetsCoverAllowances,false);
  assert.equal(checks.platformBudgetCoversLargestPlan,false);
 }
 const changed={...approved,plans:{...approved.plans,professional:{...approved.plans.professional,ai:201}}};
 const mismatched=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(changed)},prices,pilot);
 assert.equal(mismatched.standardAllowancesMatchSchedule,false);
 assert.equal(mismatched.workspaceBudgetsCoverAllowances,false);
});
test('cost caps cannot silently undercut counts or overflow the diagnostic arithmetic',()=>{
 for(const p of [
  {...approved,platformCeiling:100},
  {...approved,aiCostMicros:Number.MAX_SAFE_INTEGER-10,searchCostMicros:10}
 ]){
  const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(p)},prices,pilot);
  assert.equal(checks.platformBudgetCoversLargestPlan,false);
  assert.equal(checks.platformBudgetMatchesApprovedCeiling,p.platformCeiling===25000000);
 }
 const high=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify({...approved,platformCeiling:50000000})},prices,pilot);
 assert.equal(high.platformBudgetCoversLargestPlan,true);
 assert.equal(high.platformBudgetMatchesApprovedCeiling,false);
 const tiny={...approved,plans:{...approved.plans,business_plus:{...approved.plans.business_plus,costMicros:1}}};
 const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(tiny)},prices,pilot);
 assert.equal(checks.standardAllowancesMatchSchedule,true);
 assert.equal(checks.workspaceBudgetsCoverAllowances,false);
});
test('pilot and seat flags are independent of billing tests and cannot establish external enrollment',()=>{
 const closed=launchConfiguration({...env,PROTOTYPE_AI_ENABLED:'true',CUSTOMER_TEAM_PLAN_REQUIRED:'false'},prices,{...pilot,invitedEmailCount:0});
 assert.equal(closed.pilotAdmissionConfigured,false);
 assert.equal(closed.pilotOptionalServicesPaused,false);
 assert.equal(closed.teamSeatGateConfigured,false);
 const paused=launchConfiguration(env,prices,{...pilot,optionalServiceFlags:{customerAI:false,paymentWebhookReceipt:true}});
 assert.equal(paused.pilotOptionalServicesPaused,false);
});
test('staging diagnostic combines plan readiness and pilot safety without secrets or provider calls',()=>{
 const policy={enabled:true,currency:'USD',interval:'month',prices:Object.fromEntries(prices.map(p=>[p.plan,{amountMinor:p.amountMinor,providerPriceId:p.providerPriceId}]))};
 const result=stagingChecks({...env,CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["fictional@example.test"]',PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)},'https://businesscheck-staging.pages.dev');
 assert.ok(Object.values(result.launch).every(v=>v===true));
 assert.equal(result.pilot.invitedEmailCount,1);
 assert.ok(!JSON.stringify(result).includes('fictional@example.test'));
 assert.ok(!JSON.stringify(result).includes('price_test_'));
 assert.ok(!JSON.stringify(result).includes('private_test_search_key'));
});
