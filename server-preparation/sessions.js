// Internal session helpers. Token issuance requires a verified identity and CSRF-safe login.
export async function sessionHash(token){
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))return null;
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function verifySession(db,token,now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid time');
 const hash=await sessionHash(token);
 if(!hash)return null;
 return db.prepare("SELECT account_id FROM account_sessions WHERE token_hash=? AND revoked_at IS NULL AND created_at<=? AND expires_at>?").bind(hash,now,now).first();
}
export async function revokeSession(db,token,now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid time');
 const hash=await sessionHash(token);
 if(!hash)return false;
 const r=await db.prepare("UPDATE account_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,hash).run();
 return r.meta?.changes===1;
}
export function sessionCookie(token,maxAge){
 if(!/^[a-f0-9]{64}$/.test(token)||!Number.isSafeInteger(maxAge)||maxAge<1||maxAge>86400)throw Error('Invalid cookie');
 return '__Host-bc_session='+token+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge;
}
export const clearSessionCookie='__Host-bc_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
