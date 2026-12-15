export function restrictionStatus(rows,now){
 if(!Array.isArray(rows)||!Number.isSafeInteger(now))throw Error('Invalid restriction input');
 const active=rows.filter(r=>r.revoked_at==null&&r.starts_at<=now&&(r.ends_at==null||r.ends_at>now));
 return {blocked:active.some(r=>r.kind==='permanent'),paidBlocked:active.some(r=>r.kind==='permanent'||r.kind==='paid_cooldown')};
}
