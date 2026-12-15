import {resolveEntitlement} from './entitlements.js';
import {restrictionStatus} from './restrictions.js';

// Only call with a verified session account and server-configured plans.
export async function customerEntitlement(db,{account,workspace,plans,now}){
 if(typeof account!=='string'||!account||typeof workspace!=='string'||!workspace||!Number.isSafeInteger(now))throw Error('Invalid customer context');
 const membership=await db.prepare("SELECT role FROM memberships WHERE account_id=? AND workspace_id=?").bind(account,workspace).first();
 if(!membership||!['owner','admin','member'].includes(membership.role))return {allowed:false,plan:null};
 const restrictions=await db.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(account).all();
 if(!restrictions.success||!Array.isArray(restrictions.results))throw Error('Restriction lookup failed');
 const restriction=restrictionStatus(restrictions.results,now);
 if(restriction.blocked)return {allowed:false,plan:null};
 const billing=await db.prepare("SELECT plan_key,status,period_end FROM billing_accounts WHERE workspace_id=?").bind(workspace).first();
 return resolveEntitlement({billing,restriction,plans,now});
}
