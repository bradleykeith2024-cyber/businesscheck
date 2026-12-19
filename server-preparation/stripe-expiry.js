import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_-]{1,200}$/.test(v);

// A timeout or the passing of a local deadline is never proof of expiry.
// Release only a reservation whose exact Stripe session is confirmed expired,
// unpaid and without any subscription or payment intent attached.
export async function reconcileExpiredStripeSession({db,event,secret,now,fetcher=fetch}){
 if(!db||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||event.type!=='checkout.session.expired'||!valid(event.id,'evt_')||!Number.isSafeInteger(now))return {applied:false,reason:'invalid_event'};
 const sessionId=event.data?.object?.id;
 if(!valid(sessionId,'cs_test_'))return {applied:false,reason:'invalid_event'};
 const r=await fetcher('https://api.stripe.com/v1/checkout/sessions/'+sessionId,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Session expiry requires reconciliation');
 const s=await r.json();
 if(s.id!==sessionId||s.object!=='checkout.session'||s.livemode!==false||s.status!=='expired'||s.payment_status!=='unpaid'||s.subscription!=null||s.payment_intent!=null||!Number.isSafeInteger(s.expires_at)||s.expires_at>now)return {applied:false,reason:'reconciliation_required'};
 const tip=s.mode==='payment'&&s.metadata?.purpose==='tip',subscription=s.mode==='subscription'&&s.metadata?.purpose==='subscription';
 if(!tip&&!subscription)return {applied:false,reason:'reconciliation_required'};
 const table=tip?'tip_attempts':'checkout_attempts',id=tip?s.metadata.tip_id:s.metadata.checkout_id,workspace=s.metadata.workspace_id;
 if(!valid(id,'')||!valid(workspace,'')||s.client_reference_id!==id||s.currency!=='usd'||!Number.isSafeInteger(s.amount_total))return {applied:false,reason:'reconciliation_required'};
 const attempt=await db.prepare('SELECT id,workspace_id,state,provider_session_id,amount_minor,created_at FROM '+table+' WHERE id=?').bind(id).first();
 if(!attempt||attempt.workspace_id!==workspace||attempt.provider_session_id!==sessionId||attempt.amount_minor!==s.amount_total||s.expires_at<attempt.created_at)return {applied:false,reason:'reconciliation_required'};
 if(attempt.state==='expired')return {applied:false,reason:'already_applied'};
 if(attempt.state!=='open')return {applied:false,reason:'reconciliation_required'};
 const result=await db.prepare("UPDATE "+table+" SET state='expired',updated_at=? WHERE id=? AND workspace_id=? AND provider_session_id=? AND state='open' AND updated_at<=?").bind(now,id,workspace,sessionId,now).run();
 if(!result.success||result.meta?.changes!==1)return {applied:false,reason:'reconciliation_required'};
 return {applied:true};
}
export async function reconcileStripeExpiry({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 return reconcileExpiredStripeSession({db,event,secret,now,fetcher});
}
