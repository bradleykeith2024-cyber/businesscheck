// Internal helper only. Caller must authenticate workspace and derive limits and period on server.
// Fail closed on any database error. Never call an AI provider unless this returns true.
export async function reserveGuarded(db,{workspace,requestId,period,withSearch,cost,limits,platformCeiling}){
 if(typeof workspace!=='string'||!workspace||typeof requestId!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||typeof withSearch!=='boolean')throw Error('Invalid reservation');
 const {ai,search,costMicros}=limits;
 if(![ai,search,costMicros,cost,platformCeiling].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Invalid limits');
 if(ai===0||search<Number(withSearch)||cost>costMicros||cost>platformCeiling)return false;
 const result=await db.prepare("INSERT INTO guarded_requests(workspace_id,request_id,period_key,search_count,cost,ai_limit,search_limit,workspace_ceiling,platform_ceiling) VALUES(?,?,?,?,?,?,?,?,?)").bind(workspace,requestId,period,Number(withSearch),cost,ai,search,costMicros,platformCeiling).run();
 return result.meta?.changes===1;
}
