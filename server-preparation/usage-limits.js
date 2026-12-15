// Preparation only: limits must be configured server-side after cost validation.
export function usageAllowed(used,limit,requested=1){
 return [used,limit,requested].every(Number.isSafeInteger)&&used>=0&&limit>=0&&requested>0&&requested<=limit-used;
}
export async function reserveUsage(db,workspace,period,kind,limit,cost,ceiling){
 if(!['ai_requests','search_requests'].includes(kind)||![limit,cost,ceiling].every(Number.isSafeInteger)||limit<1||cost<0||ceiling<cost||!workspace||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw Error('Invalid reservation');
 // Only call after verified authorization and server-derived entitlement.
 const result=await db.prepare("INSERT INTO usage_periods(workspace_id,period_key,"+kind+",reserved_cost_micros) VALUES(?,?,1,?) ON CONFLICT(workspace_id,period_key) DO UPDATE SET "+kind+"="+kind+"+1,reserved_cost_micros=reserved_cost_micros+excluded.reserved_cost_micros WHERE "+kind+"<? AND reserved_cost_micros<=?").bind(workspace,period,cost,limit,ceiling-cost).run();
 return result.meta?.changes===1;
}

 // Reserve a combined AI request and optional research request in one statement.
export async function reserveCombined(db,workspace,period,limits,withSearch,cost){
 const {ai,search,costMicros}=limits;
 if(!workspace||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||typeof withSearch!=='boolean'||![ai,search,costMicros,cost].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Invalid reservation');
 const n=withSearch?1:0;
 if(ai<1||search<n||cost>costMicros)return false;
 const r=await db.prepare("INSERT INTO usage_periods(workspace_id,period_key,ai_requests,search_requests,reserved_cost_micros) VALUES(?,?,1,?,?) ON CONFLICT(workspace_id,period_key) DO UPDATE SET ai_requests=ai_requests+1,search_requests=search_requests+excluded.search_requests,reserved_cost_micros=reserved_cost_micros+excluded.reserved_cost_micros WHERE ai_requests<? AND search_requests<=? AND reserved_cost_micros<=?").bind(workspace,period,n,cost,ai,search-n,costMicros-cost).run();
 return r.meta?.changes===1;
}
