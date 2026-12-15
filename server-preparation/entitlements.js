// Server-side entitlement preparation. No prices or allowances are finalized.
// All arguments must originate from verified server records, not browser input.
export function resolveEntitlement({billing,restriction,plans,now}){
 if(!Number.isSafeInteger(now)||!plans||!Object.hasOwn(plans,'free'))throw Error('Invalid entitlement configuration');
 if(restriction?.blocked)return {allowed:false,plan:null};
 const paid=!!billing&&!restriction?.paidBlocked&&billing.status==='active'&&Number.isSafeInteger(billing.period_end)&&billing.period_end>now&&billing.plan_key!=='free'&&Object.hasOwn(plans,billing.plan_key);
 const key=paid?billing.plan_key:'free',p=plans[key];
 if(!p||![p.ai,p.search,p.costMicros].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Invalid plan limits');
 return {allowed:true,plan:key,ai:p.ai,search:p.search,costMicros:p.costMicros};
}
