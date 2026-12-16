import {authorizeCheckout} from './checkout-gate.js';

// No provider call occurs here. Reserve the workspace before any external side effect.
export async function reserveCheckout(db,{account,workspace,plan,policy,now,id=crypto.randomUUID()}){
 const gate=await authorizeCheckout(db,{account,workspace,plan,policy,now});
 if(!gate.allowed)return gate;
 if(typeof id!=='string'||!/^[a-zA-Z0-9-]{1,128}$/.test(id))throw Error('Invalid attempt ID');
 const result=await db.prepare("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner') AND NOT EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=? AND kind IN ('permanent','paid_cooldown') AND revoked_at IS NULL AND starts_at<=? AND (ends_at IS NULL OR ends_at>?)) AND NOT EXISTS(SELECT 1 FROM billing_accounts WHERE workspace_id=? AND (provider_subscription_id IS NOT NULL OR status<>'free' OR plan_key<>'free')) ON CONFLICT DO NOTHING").bind(id,workspace,account,plan,gate.price.providerPriceId,gate.price.amountMinor,now,now,workspace,account,account,now,now,workspace).run();
 if(!result.success)throw Error('Checkout reservation failed');
 if(result.meta?.changes!==1)return {allowed:false,reason:'checkout_already_pending_or_access_changed'};
 return {allowed:true,attemptId:id,idempotencyKey:'businesscheck/checkout/'+id,price:gate.price,providerCustomerId:gate.providerCustomerId};
}
// Only server-side provider adapters may call this. No client redirect may confirm payment.
export async function recordCheckoutCreation(db,{id,state,sessionId=null,now}){
 if(typeof id!=='string'||!['open','uncertain','failed'].includes(state)||!Number.isSafeInteger(now))throw Error('Invalid checkout result');
 if(state==='open'&&(typeof sessionId!=='string'||! /^[A-Za-z0-9_-]{1,200}$/.test(sessionId)))throw Error('Invalid provider session');
 if(state!=='open'&&sessionId!==null)throw Error('Unexpected session ID');
 const result=await db.prepare("UPDATE checkout_attempts SET state=?,provider_session_id=?,updated_at=? WHERE id=? AND state='creating' AND updated_at<=?").bind(state,sessionId,now,id,now).run();
 if(!result.success)throw Error('Checkout outcome write failed');
 return result.meta?.changes===1;
}
