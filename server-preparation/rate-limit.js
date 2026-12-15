// Caller supplies verified server-side scope and current epoch seconds.
export async function takeRateSlot(db,scope,now,windowSeconds,limit){
 if(typeof scope!=='string'||!scope||scope.length>256||![now,windowSeconds,limit].every(Number.isSafeInteger)||now<0||windowSeconds<1||limit<1)throw Error('Invalid rate policy');
 const start=now-now%windowSeconds;
 const r=await db.prepare("INSERT INTO request_windows(scope,window_start,requests) VALUES(?,?,1) ON CONFLICT(scope,window_start) DO UPDATE SET requests=requests+1 WHERE requests<?").bind(scope,start,limit).run();
 return {allowed:r.meta?.changes===1,retryAfter:windowSeconds-(now-start)};
}
