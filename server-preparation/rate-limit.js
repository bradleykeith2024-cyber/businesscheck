// Caller supplies verified server-side scope and current epoch seconds.
export async function takeRateSlot(db,scope,now,windowSeconds,limit){
 if(typeof scope!=='string'||!scope||scope.length>256||![now,windowSeconds,limit].every(Number.isSafeInteger)||now<0||windowSeconds<1||limit<1)throw Error('Invalid rate policy');
 const start=now-now%windowSeconds;
 const r=await db.prepare("INSERT INTO request_windows(scope,window_start,requests) VALUES(?,?,1) ON CONFLICT(scope,window_start) DO UPDATE SET requests=requests+1 WHERE requests<? RETURNING scope,window_start,requests").bind(scope,start,limit).run();
 // A successful empty result means the existing window is full. Require the
 // exact returned row for approval; ambiguous or failed storage results are
 // errors rather than evidence that a slot was granted or the limit reached.
 if(r?.success!==true||!Array.isArray(r.results)||r.results.length>1)throw Error('Rate reservation not confirmed');
 const retryAfter=windowSeconds-(now-start);
 if(r.results.length===0)return {allowed:false,retryAfter};
 const row=r.results[0];
 if(row?.scope!==scope||row.window_start!==start||!Number.isSafeInteger(row.requests)||row.requests<1||row.requests>limit)throw Error('Rate reservation not confirmed');
 return {allowed:true,retryAfter};
}
