// Preliminary seat capacity check. Actual membership additions must enforce this atomically.
export function seatAvailable(plan,activeMembers,pendingInvites,enterpriseLimit){
 const limits={free:1,professional:1,business:5,business_plus:20};
 const limit=plan==='enterprise'?enterpriseLimit:Object.hasOwn(limits,plan)?limits[plan]:null;
 return [limit,activeMembers,pendingInvites].every(Number.isSafeInteger)&&limit>0&&activeMembers>=0&&pendingInvites>=0&&activeMembers<limit-pendingInvites;
}

// Commercial invitation capacity must be explicitly configured. These are
// total membership seats including the owner, not extra employee seats.
export function configuredTeamSeatLimits(raw){
 let value;try{value=JSON.parse(raw);}catch{return null;}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='business,business_plus')return null;
 if(![value.business,value.business_plus].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=1000))return null;
 return {business:value.business,business_plus:value.business_plus};
}
