// D1 change counts can include associated trigger writes. Confirm exactly one
// returned primary record instead of comparing meta.changes to one. Callers
// supply trusted expected IDs for their own atomic SQL statements.
export function confirmedBillingWrite(result,expected){
 if(result?.success!==true||!Array.isArray(result.results)||result.results.length!==1)return false;
 const row=result.results[0],keys=Object.keys(expected??{});
 return keys.length>0&&row!==null&&typeof row==='object'&&!Array.isArray(row)&&keys.every(key=>Object.hasOwn(row,key)&&row[key]===expected[key]);
}
