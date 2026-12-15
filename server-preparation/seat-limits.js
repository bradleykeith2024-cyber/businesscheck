// Preliminary seat capacity check. Actual membership additions must enforce this atomically.
export function seatAvailable(plan,activeMembers,pendingInvites,enterpriseLimit){
 const limits={free:1,professional:1,business:5,business_plus:20};
 const limit=plan==='enterprise'?enterpriseLimit:Object.hasOwn(limits,plan)?limits[plan]:null;
 return [limit,activeMembers,pendingInvites].every(Number.isSafeInteger)&&limit>0&&activeMembers>=0&&pendingInvites>=0&&activeMembers<limit-pendingInvites;
}
