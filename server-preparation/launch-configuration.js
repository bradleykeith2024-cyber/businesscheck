import {configuredCustomerAIPolicy} from './customer-ai-policy.js';
import {configuredTeamSeatLimits} from './seat-limits.js';
import {newCheckoutPlans} from './checkout-gate.js';
import {launchSubscriptionPrices} from './launch-catalog.js';

// Mirror the approved pricing.json schedule in plain JS for the Pages
// Functions bundler; regression tests verify agreement across both sources.
const standard=Object.freeze({
 free:Object.freeze({price:0,seats:1,ai:20,search:3}),
 professional:Object.freeze({price:1500,seats:1,ai:200,search:30}),
 business:Object.freeze({price:launchSubscriptionPrices.business,seats:5,ai:500,search:100}),
 business_plus:Object.freeze({price:launchSubscriptionPrices.business_plus,seats:20,ai:1000,search:200})
});

// This is a diagnostic of local configuration against the owner-approved
// launch-preparation schedule, never a grant of access or a release decision.
export function launchConfiguration(env,prices,pilot){
 const plans=standard;
 const keys=Object.keys(plans);
 const policy=configuredCustomerAIPolicy(env.CUSTOMER_AI_POLICY);
 const allPlans=!!policy&&keys.every(k=>Object.hasOwn(policy.plans,k));
 const allowanceMatch=allPlans&&keys.every(k=>policy.plans[k].ai===plans[k].ai&&policy.plans[k].search===plans[k].search);
 // BigInt avoids overflow when validating otherwise safe integer values
 // multiplied by configured counts. Never return any internal budget values.
 const fullBudget=k=>BigInt(policy.plans[k].ai)*BigInt(policy.aiCostMicros)+BigInt(policy.plans[k].search)*BigInt(policy.searchCostMicros);
 const workspaceBudgetsCover=allPlans&&keys.every(k=>BigInt(policy.plans[k].costMicros)>=fullBudget(k));
 const platformCoversLargest=allPlans&&keys.every(k=>BigInt(policy.platformCeiling)>=fullBudget(k));
 const seats=configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS);
 // Only purchasable plans are launch-priced. Historical Professional may remain
 // configured at its recorded test price without becoming purchasable again.
 const purchasePrices=prices.filter(p=>newCheckoutPlans.includes(p.plan));
 const pricePlansComplete=purchasePrices.length===newCheckoutPlans.length&&newCheckoutPlans.every(k=>purchasePrices.some(p=>p.plan===k));
 return {
  standardTestPricesConfigured:pricePlansComplete,
  testPricesMatchLaunchSchedule:pricePlansComplete&&newCheckoutPlans.every(k=>purchasePrices.find(p=>p.plan===k).amountMinor===standard[k].price),
  aiPolicyValid:!!policy,
  standardAllowancesMatchSchedule:allowanceMatch,
  workspaceBudgetsCoverAllowances:workspaceBudgetsCover,
  platformBudgetCoversLargestPlan:platformCoversLargest,
  platformBudgetMatchesApprovedCeiling:!!policy&&policy.platformCeiling===25000000,
  aiBindingConfigured:typeof env.AI?.run==='function',
  searchKeyConfigured:typeof env.TAVILY_API_KEY==='string'&&env.TAVILY_API_KEY.trim().length>0,
  teamSeatGateConfigured:env.CUSTOMER_TEAM_PLAN_REQUIRED==='true'&&!!seats&&seats.business===standard.business.seats&&seats.business_plus===standard.business_plus.seats,
  pilotAdmissionConfigured:pilot.admissionEnabled===true&&pilot.allowlistConfigured===true&&pilot.invitedEmailCount>0,
  pilotOptionalServicesPaused:Object.values(pilot.optionalServiceFlags).every(v=>v===false)&&env.PROTOTYPE_AI_ENABLED!=='true'
 };
}
