// Budget planning only. All cost inputs are integer USD microdollars.
// Use conservative verified upper bounds, including input, output and research costs.
export function allowanceBudget({priceMinor,nonAiCostMicros,targetMarginBps,aiUnitMicros,searchUnitMicros,searchShareBps}){
 const vals=[priceMinor,nonAiCostMicros,targetMarginBps,aiUnitMicros,searchUnitMicros,searchShareBps];
 if(!vals.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000000)||priceMinor>1000000||targetMarginBps>10000||searchShareBps>10000||!aiUnitMicros||!searchUnitMicros)throw Error('Invalid budget');
 const revenue=priceMinor*10000;
 const budget=Math.max(0,Math.floor(revenue*(10000-targetMarginBps)/10000)-nonAiCostMicros);
 const searchBudget=Math.floor(budget*searchShareBps/10000);
 const search=Math.floor(searchBudget/searchUnitMicros);
 const ai=Math.floor((budget-search*searchUnitMicros)/aiUnitMicros);
 return {ai,search,costMicros:budget,estimatedMaxCost:ai*aiUnitMicros+search*searchUnitMicros,marginTargetFeasible:nonAiCostMicros<=Math.floor(revenue*(10000-targetMarginBps)/10000)};
}
