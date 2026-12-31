import {restrictionStatus} from './restrictions.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';

// Provider-neutral checkout gate. A provider adapter must still create the hosted
// session with a durable idempotency key and reconcile signed provider events.
// Keep historical Professional prices readable for signed event reconciliation.
export const checkoutPlans=Object.freeze(['professional','business','business_plus']);
export const newCheckoutPlans=Object.freeze(['business','business_plus']);

export function checkoutPrice(policy,plan){
 if(!checkoutPlans.includes(plan)||!policy||policy.enabled!==true||policy.currency!=='USD'||policy.interval!=='month')return null;
 const entry=Object.hasOwn(policy.prices??{},plan)?policy.prices[plan]:null;
 if(!entry||!Number.isSafeInteger(entry.amountMinor)||entry.amountMinor<=0||typeof entry.providerPriceId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(entry.providerPriceId))return null;
 return {plan,amountMinor:entry.amountMinor,providerPriceId:entry.providerPriceId,currency:'USD',interval:'month'};
}

export async function authorizeCheckout(db,{account,workspace,plan,policy,now}){
 if(!db||typeof account!=='string'||!account||typeof workspace!=='string'||!workspace||workspace.length>128||!Number.isSafeInteger(now))return {allowed:false,reason:'invalid_context'};
 if(!newCheckoutPlans.includes(plan))return {allowed:false,reason:'checkout_unavailable'};
 const price=checkoutPrice(policy,plan);
 if(!price||!isLaunchSubscriptionPrice(plan,price.amountMinor))return {allowed:false,reason:'checkout_unavailable'};
 const membership=await db.prepare("SELECT role FROM memberships WHERE account_id=? AND workspace_id=? AND role='owner'").bind(account,workspace).first();
 if(membership?.role!=='owner')return {allowed:false,reason:'owner_required'};
 const restrictions=await db.prepare("SELECT kind,starts_at,ends_at,revoked_at FROM account_restrictions WHERE account_id=?").bind(account).all();
 if(!restrictions.success||!Array.isArray(restrictions.results))throw Error('Restriction lookup failed');
 if(restrictionStatus(restrictions.results,now).paidBlocked)return {allowed:false,reason:'paid_access_restricted'};
 const billing=await db.prepare("SELECT provider_customer_id,provider_subscription_id,plan_key,status FROM billing_accounts WHERE workspace_id=?").bind(workspace).first();
 // Existing subscription IDs require provider reconciliation before a new checkout.
 if(billing&&(billing.provider_subscription_id!=null||billing.status!=='free'||billing.plan_key!=='free'))return {allowed:false,reason:'billing_review_required'};
 return {allowed:true,price,providerCustomerId:billing?.provider_customer_id??null};
}
