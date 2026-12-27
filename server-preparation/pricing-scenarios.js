// Offline illustration only, never a checkout, entitlement, price change,
// bank balance or AI spending authorization. Inputs/results are integer USD microdollars.
const bounded=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const bps=v=>bounded(v,10000);
const ratio=(amount,share)=>Math.floor(amount*share/10000);
const fields=['aiUnitMicros','searchUnitMicros','paymentFixedMicros','operatingCostMicros','taxProvisionMicros','disputeBufferMicros'];
export function comparePlanScenarios(pricing,scenario){
 if(pricing?.currency!=='USD'||pricing.billingInterval!=='month'||pricing.usageLimits?.searchAlsoUsesAIRequest!==true||
    !scenario||!fields.every(key=>bounded(scenario[key],1000000000))||
    !['paymentFeeBps','aiUseBps','searchUseBps','releasedPrincipalBps'].every(key=>bps(scenario[key])))throw Error('Invalid pricing scenario');
 const result=[];
 for(const key of ['free','professional','business','business_plus','enterprise']){
  const plan=pricing.plans?.[key];
  if(!plan)throw Error('Unknown prepared plan');
  if(key==='enterprise'){
   if(plan.customQuote!==true||plan.priceMinor!==null)throw Error('Expected custom quoted plan');
   result.push({plan:key,customQuote:true});continue;
  }
  const limits=pricing.usageLimits.plans?.[key];
  if(!bounded(plan.priceMinor,1000000)||!bounded(limits?.ai,100000)||!bounded(limits?.search,limits.ai))throw Error('Invalid prepared limits');
  const grossMicros=plan.priceMinor*10000;
  const modeledReleasedMicros=ratio(grossMicros,scenario.releasedPrincipalBps),modeledHeldMicros=grossMicros-modeledReleasedMicros;
  const aiRequests=ratio(limits.ai,scenario.aiUseBps),searchRequests=Math.min(aiRequests,ratio(limits.search,scenario.searchUseBps));
  const modelCostMicros=aiRequests*scenario.aiUnitMicros,searchCostMicros=searchRequests*scenario.searchUnitMicros;
  const feeMicros=grossMicros===0?0:Math.ceil(grossMicros*scenario.paymentFeeBps/10000)+scenario.paymentFixedMicros;
  const totalCostMicros=modelCostMicros+searchCostMicros+feeMicros+scenario.operatingCostMicros+scenario.taxProvisionMicros+scenario.disputeBufferMicros;
  // Contribution is an economics illustration; restricted receipts may not
  // cover operating costs. A cash deficit is a need for independently verified
  // operating funds, not a suggestion to use the refund reserve.
  result.push({plan:key,priceMinor:plan.priceMinor,aiRequests,searchRequests,grossMicros,modeledHeldMicros,modeledReleasedMicros,modelCostMicros,searchCostMicros,feeMicros,totalCostMicros,
   hypotheticalContributionMicros:grossMicros-totalCostMicros,
   hypotheticalCashAfterHoldsMicros:modeledReleasedMicros-totalCostMicros,
   hypotheticalOutsideCashNeededMicros:Math.max(0,totalCostMicros-modeledReleasedMicros),
   capacityAuthorized:false});
 }
 return {illustrativeOnly:true,actualSettlementVerified:false,spendingAuthorized:false,rows:result};
}

// Cohorts are independent fictional groups, not customer or settlement records.
// Splitting a tier by hold status lets the model represent staggered receipts
// and distinguish positive unit economics from a shortfall in usable cash.
export function comparePortfolioScenarios(pricing,cohorts){
 if(!Array.isArray(cohorts)||cohorts.length===0||cohorts.length>100)throw Error('Invalid portfolio cohorts');
 const keys=['grossMicros','modeledHeldMicros','modeledReleasedMicros','modelCostMicros','searchCostMicros','feeMicros','totalCostMicros','aiRequests','searchRequests'];
 const totals=Object.fromEntries(keys.map(key=>[key,0]));
 let totalWorkspaces=0,freeWorkspaces=0,freeCostMicros=0,paidCostMicros=0;
 const add=(a,b)=>{
  const value=a+b;if(!Number.isSafeInteger(value))throw Error('Portfolio exceeds safe integer range');return value;
 };
 const scale=(n,count)=>{
  const value=n*count;if(!Number.isSafeInteger(value))throw Error('Portfolio exceeds safe integer range');return value;
 };
 const rows=cohorts.map(cohort=>{
  if(!cohort||typeof cohort!=='object'||!['free','professional','business','business_plus'].includes(cohort.plan)||
     !bounded(cohort.workspaces,100000)||cohort.workspaces===0)throw Error('Invalid portfolio cohort');
  const row=comparePlanScenarios(pricing,cohort.scenario).rows.find(item=>item.plan===cohort.plan);
  if(cohort.plan==='free'?row.grossMicros!==0:row.grossMicros===0)throw Error('Invalid free or paid plan price');
  const count=cohort.workspaces;
  const scaled=Object.fromEntries(keys.map(key=>[key,scale(row[key],count)]));
  for(const key of keys)totals[key]=add(totals[key],scaled[key]);
  totalWorkspaces=add(totalWorkspaces,count);
  if(cohort.plan==='free'){
   freeWorkspaces=add(freeWorkspaces,count);
   freeCostMicros=add(freeCostMicros,scaled.totalCostMicros);
  }else paidCostMicros=add(paidCostMicros,scaled.totalCostMicros);
  return {plan:cohort.plan,workspaces:count,...scaled,
   hypotheticalContributionMicros:scaled.grossMicros-scaled.totalCostMicros,
   hypotheticalCashAfterHoldsMicros:scaled.modeledReleasedMicros-scaled.totalCostMicros};
 });
 const paidContributionMicros=totals.grossMicros-paidCostMicros;
 const hypotheticalCashAfterHoldsMicros=totals.modeledReleasedMicros-totals.totalCostMicros;
 return {illustrativeOnly:true,actualSettlementVerified:false,spendingAuthorized:false,enterpriseModeled:false,
  totalWorkspaces,freeWorkspaces,freeCostMicros,paidCostMicros,paidContributionMicros,
  ...totals,hypotheticalContributionMicros:totals.grossMicros-totals.totalCostMicros,
  hypotheticalCashAfterHoldsMicros,
  hypotheticalOutsideCashNeededMicros:Math.max(0,-hypotheticalCashAfterHoldsMicros),rows};
}
