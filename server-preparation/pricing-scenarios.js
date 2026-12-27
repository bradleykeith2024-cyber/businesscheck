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
