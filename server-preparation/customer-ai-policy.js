// The AI execution path and the owner dashboard must agree on the policy.
// Invalid or incomplete configuration must never authorize a provider call or
// advertise allowances. No pricing, request limits or costs are inferred.
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
export function configuredCustomerAIPolicy(raw){
 if(typeof raw!=='string'||!raw.trim())return null;
 let policy;
 try{policy=JSON.parse(raw);}catch{return null;}
 if(!record(policy)||!record(policy.plans)||!Object.hasOwn(policy.plans,'free'))return null;
 const {aiCostMicros,searchCostMicros,platformCeiling,requestsPerMinute,plans}=policy;
 if(![aiCostMicros,searchCostMicros,platformCeiling,requestsPerMinute].every(v=>Number.isSafeInteger(v)&&v>0))return null;
 if(!Number.isSafeInteger(aiCostMicros+searchCostMicros))return null;
 for(const plan of Object.values(plans)){
  if(!record(plan)||![plan.ai,plan.search,plan.costMicros].every(v=>Number.isSafeInteger(v)&&v>=0))return null;
 }
 return policy;
}
