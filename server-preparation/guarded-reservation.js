// Internal helper only. Caller must authenticate workspace and derive limits and period on server.
// Fail closed on any database error. Never call an AI provider unless this returns true.
export async function reserveGuarded(db,{workspace,requestId,period,withSearch,cost,limits,platformCeiling}){
 if(typeof workspace!=='string'||!workspace||typeof requestId!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||typeof withSearch!=='boolean')throw Error('Invalid reservation');
 const {ai,search,costMicros}=limits;
 if(![ai,search,costMicros,cost,platformCeiling].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Invalid limits');
 if(ai===0||search<Number(withSearch)||cost>costMicros||cost>platformCeiling)return false;
 try{
  const result=await db.prepare("INSERT INTO guarded_requests(workspace_id,request_id,period_key,search_count,cost,ai_limit,search_limit,workspace_ceiling,platform_ceiling) VALUES(?,?,?,?,?,?,?,?,?) RETURNING request_id").bind(workspace,requestId,period,Number(withSearch),cost,ai,search,costMicros,platformCeiling).run();
  // D1 meta.changes includes trigger writes, so a successful reservation can
  // report more than one change. Require the exact row returned by the insert.
  if(result?.success!==true || !Array.isArray(result.results) ||
    result.results.length!==1 || result.results[0]?.request_id!==requestId)throw Error('Spending reservation not confirmed');
  return true;
 }catch(error){
  // SQLite trigger aborts roll back the complete reservation. D1 may wrap
  // those exact messages with its error prefix and SQLite constraint code.
  // Only these known allowance refusals are normal; all other errors propagate.
  const exhausted=/^(?:D1_ERROR: )?(?:(?:workspace|platform) )?allowance exhausted(?:: SQLITE_CONSTRAINT(?:_TRIGGER)?(?: \(extended: SQLITE_CONSTRAINT_TRIGGER\))?)?$/;
  if([error?.message,error?.cause?.message].some(message=>typeof message==='string'&&exhausted.test(message)))return false;
  throw error;
 }
}
