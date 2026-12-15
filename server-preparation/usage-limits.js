// Preparation only: limits must be configured server-side after cost validation.
export function usageAllowed(used,limit,requested=1){
 return [used,limit,requested].every(Number.isSafeInteger)&&used>=0&&limit>=0&&requested>0&&requested<=limit-used;
}
export async function reserveUsage(db,workspace,period,kind,limit,cost,ceiling){
 if(!['ai_requests','search_requests'].includes(kind)||![limit,cost,ceiling].every(Number.isSafeInteger)||limit<1||cost<0||ceiling<cost||!workspace||!/^\d{4}-\d{2}$/.test(period))throw Error('Invalid reservation');
 // Only call after verified authorization and server-derived entitlement.
 const result=await db.prepare("INSERT INTO usage_periods(workspace_id,period_key,"+kind+",reserved_cost_micros) VALUES(?,?,1,?) ON CONFLICT(workspace_id,period_key) DO UPDATE SET "+kind+"="+kind+"+1,reserved_cost_micros=reserved_cost_micros+excluded.reserved_cost_micros WHERE "+kind+"<? AND reserved_cost_micros<=?").bind(workspace,period,cost,limit,ceiling-cost).run();
 return result.meta?.changes===1;
}
