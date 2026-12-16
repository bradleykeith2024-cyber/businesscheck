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
 return db.prepare("SELECT s.account_id FROM account_sessions s WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>? AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=s.account_id AND r.kind=\'permanent\' AND r.revoked_at IS NULL AND r.starts_at<=?)").bind(hash,now,now,now).first();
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

 // Issue only after verified login; never accept accountId from an untrusted client.
export async function issueSession(db,accountId,now,ttl=3600){
 if(typeof accountId!=='string'||!accountId||!Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(ttl)||ttl<1||ttl>86400||!Number.isSafeInteger(now+ttl))throw Error('Invalid session');
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 const hash=await sessionHash(token);
 const r=await db.prepare("INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)").bind(hash,accountId,now,now+ttl).run();
 if(r.meta?.changes!==1)throw Error('Session creation failed');
 return {cookie:sessionCookie(token,ttl),expiresAt:now+ttl};
}
export async function workspaceRole(db,accountId,workspaceId){
 if(!accountId||!workspaceId)return null;
 const r=await db.prepare("SELECT role FROM memberships WHERE account_id=? AND workspace_id=?").bind(accountId,workspaceId).first();
 return ['owner','admin','member'].includes(r?.role)?r.role:null;
}

// Accept exactly one well-formed session cookie; ambiguous cookies fail closed.
export function readSessionToken(request){
 const header=request.headers.get('Cookie')||'';
 const matches=header.split(';').map(part=>part.trim()).filter(part=>part.startsWith('__Host-bc_session='));
 if(matches.length!==1)return null;
 const token=matches[0].slice('__Host-bc_session='.length);
 return /^[a-f0-9]{64}$/.test(token)?token:null;
}
export async function authenticatedAccount(db,request,now){
 const token=readSessionToken(request);
 if(!token)return null;
 const session=await verifySession(db,token,now);
 return typeof session?.account_id==='string'&&session.account_id?session.account_id:null;
}
