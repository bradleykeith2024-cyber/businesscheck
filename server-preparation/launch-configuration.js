import pricing from './pricing.json' with {type:'json'};
import {configuredCustomerAIPolicy} from './customer-ai-policy.js';
import {configuredTeamSeatLimits} from './seat-limits.js';
import {checkoutPlans} from './checkout-gate.js';

// This is a diagnostic of local configuration against the owner-approved
// launch-preparation schedule, never a grant of access or a release decision.
export function launchConfiguration(env,prices,pilot){
 const plans=pricing.usageLimits.plans;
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
 const pricePlansComplete=prices.length===checkoutPlans.length&&checkoutPlans.every(k=>prices.some(p=>p.plan===k));
 return {
  standardTestPricesConfigured:pricePlansComplete,
  testPricesMatchLaunchSchedule:pricePlansComplete&&checkoutPlans.every(k=>prices.find(p=>p.plan===k).amountMinor===pricing.plans[k].priceMinor),
  aiPolicyValid:!!policy,
  standardAllowancesMatchSchedule:allowanceMatch,
  workspaceBudgetsCoverAllowances:workspaceBudgetsCover,
  platformBudgetCoversLargestPlan:platformCoversLargest,
  aiBindingConfigured:typeof env.AI?.run==='function',
  searchKeyConfigured:typeof env.TAVILY_API_KEY==='string'&&env.TAVILY_API_KEY.trim().length>0,
  teamSeatGateConfigured:env.CUSTOMER_TEAM_PLAN_REQUIRED==='true'&&!!seats&&seats.business===pricing.plans.business.maxUsers&&seats.business_plus===pricing.plans.business_plus.maxUsers,
  pilotAdmissionConfigured:pilot.admissionEnabled===true&&pilot.allowlistConfigured===true&&pilot.invitedEmailCount>0,
  pilotOptionalServicesPaused:Object.values(pilot.optionalServiceFlags).every(v=>v===false)&&env.PROTOTYPE_AI_ENABLED!=='true'
 };
}
