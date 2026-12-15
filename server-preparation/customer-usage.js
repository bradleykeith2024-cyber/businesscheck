// Customer-safe usage summary. Inputs must come from authorized server records.
export function usageSummary(entitlement,usage,renewalAt){
 if(entitlement?.allowed!==true)throw Error('Access denied');
 if(!Number.isSafeInteger(renewalAt)||renewalAt<=0)throw Error('Invalid renewal');
 const metric=(used,limit)=>{if(![used,limit].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Invalid usage');return {used,limit,remaining:Math.max(0,limit-used)};};
 const ai=metric(usage?.ai_requests??0,entitlement.ai),search=metric(usage?.search_requests??0,entitlement.search);
 const budget=metric(usage?.reserved_cost_micros??0,entitlement.costMicros);
 return {plan:entitlement.plan,ai,search,renewalAt,aiPaused:ai.remaining===0||budget.remaining===0,searchPaused:search.remaining===0||ai.remaining===0||budget.remaining===0,overageCharges:false};
}
