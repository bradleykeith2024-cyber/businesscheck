import {confirmedBillingWrite} from './billing-write-confirmation.js';
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
// Tip amount is explicitly chosen by the customer, never added to a subscription.
export function validTipAmount(amountMinor){return Number.isSafeInteger(amountMinor)&&amountMinor>=100&&amountMinor<=10000;}
export async function reserveTip(db,{account,workspace,amountMinor,consent,enabled,now,attemptId=crypto.randomUUID()}){
 if(enabled!==true||consent!==true||!validTipAmount(amountMinor)||![account,workspace,attemptId].every(id)||!Number.isSafeInteger(now)||now<0)return {allowed:false};
 const result=await db.prepare("INSERT INTO tip_attempts(id,workspace_id,account_id,amount_minor,created_at,updated_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner') AND NOT EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=? AND kind='permanent' AND revoked_at IS NULL AND starts_at<=?) ON CONFLICT DO NOTHING").bind(attemptId,workspace,account,amountMinor,now,now,workspace,account,account,now).run();
 if(!result.success)throw Error('Tip reservation failed');
 return result.meta?.changes===1?{allowed:true,attemptId,amountMinor,idempotencyKey:'businesscheck/tip/'+attemptId}:{allowed:false};
}
export async function recordTipCreation(db,{attemptId,state,sessionId=null,now}){
 if(!id(attemptId)||!['open','failed','uncertain'].includes(state)||!Number.isSafeInteger(now)||now<0)throw Error('Invalid tip result');
 if(state==='open'?(!sessionId||typeof sessionId!=='string'||! /^[A-Za-z0-9_-]{1,200}$/.test(sessionId)):sessionId!==null)throw Error('Invalid session');
 const r=await db.prepare("UPDATE tip_attempts SET state=?,provider_session_id=?,updated_at=? WHERE id=? AND state='creating' AND updated_at<=?").bind(state,sessionId,now,attemptId,now).run();
 if(!r.success)throw Error('Tip outcome write failed');
 return r.meta?.changes===1;
}
// Trusted provider adapter only: validate signature and retrieve current payment
// state before invoking. Never activate a membership or allocate AI allowances.
export function validateTipCompletion({attempt,snapshot,now}){
 if(!attempt||!snapshot||attempt.state!=='open'||!attempt.provider_session_id||!Number.isSafeInteger(now))return null;
 if(![snapshot.eventId,snapshot.paymentId].every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(v)))return null;
 if(snapshot.attemptId!==attempt.id||snapshot.sessionId!==attempt.provider_session_id||snapshot.workspaceId!==attempt.workspace_id||snapshot.purpose!=='tip'||snapshot.mode!=='payment'||snapshot.paymentStatus!=='paid'||snapshot.currency!=='USD')return null;
 if(!validTipAmount(snapshot.amountMinor)||snapshot.amountMinor!==attempt.amount_minor||!Number.isSafeInteger(snapshot.paidAt)||snapshot.paidAt<attempt.created_at||snapshot.paidAt>now)return null;
 return {attemptId:attempt.id,eventId:snapshot.eventId,paymentId:snapshot.paymentId,amountMinor:snapshot.amountMinor,paidAt:snapshot.paidAt};
}
export async function completeTip(db,{snapshot,now}){
 if(!snapshot||!id(snapshot.attemptId))return {applied:false};
 const prior=await db.prepare("SELECT c.payment_id,c.amount_minor,a.provider_session_id,a.workspace_id FROM tip_completions c JOIN tip_attempts a ON a.id=c.attempt_id WHERE c.attempt_id=?").bind(snapshot.attemptId).first();
 if(prior)return {applied:false,reason:prior.payment_id===snapshot.paymentId&&prior.amount_minor===snapshot.amountMinor&&prior.provider_session_id===snapshot.sessionId&&prior.workspace_id===snapshot.workspaceId?'already_applied':'reconciliation_required'};
 const attempt=await db.prepare("SELECT * FROM tip_attempts WHERE id=?").bind(snapshot.attemptId).first();
 const tip=validateTipCompletion({attempt,snapshot,now});
 if(!tip)return {applied:false,reason:'reconciliation_required'};
 const r=await db.prepare("INSERT INTO tip_completions(attempt_id,event_id,payment_id,amount_minor,paid_at,recorded_at) VALUES(?,?,?,?,?,?) RETURNING attempt_id,event_id,payment_id").bind(tip.attemptId,tip.eventId,tip.paymentId,tip.amountMinor,tip.paidAt,now).run();
 if(!confirmedBillingWrite(r,{attempt_id:tip.attemptId,event_id:tip.eventId,payment_id:tip.paymentId}))throw Error('Tip requires reconciliation');
 return {applied:true};
}
