import {provisionAccount} from './account-provisioning.js';
import {issueSession} from './sessions.js';
import {restrictionStatus} from './restrictions.js';

// Internal callback helper only. Identity MUST come from a validated OIDC exchange,
// never from a browser request body. The callback must validate state, PKCE and nonce.
export async function completeVerifiedLogin(db,identity,now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid time');
 const result=await provisionAccount(db,identity,{account:crypto.randomUUID(),workspace:crypto.randomUUID()},'My Business');
 const rows=await db.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(result.accountId).all();
 if(!rows.success||!Array.isArray(rows.results))throw Error('Restriction lookup failed');
 if(restrictionStatus(rows.results,now).blocked)return {allowed:false};
 const session=await issueSession(db,result.accountId,now);
 return {allowed:true,created:result.created,cookie:session.cookie,expiresAt:session.expiresAt};
}
