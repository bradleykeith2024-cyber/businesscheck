import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {checkoutPrice} from './checkout-gate.js';

const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);

// Accept only an initial paid subscription snapshot retrieved by a trusted,
// authenticated provider adapter after webhook signature verification.
// This is not a webhook verifier or a browser-facing endpoint.
export function validateInitialSubscription({attempt,snapshot,policy,now}){
 if(!attempt||!snapshot||!Number.isSafeInteger(now)||now<0)return null;
 if(attempt.state!=='open'||!validId(attempt.id)||!validId(attempt.provider_session_id))return null;
 const price=checkoutPrice(policy,attempt.plan_key);
 if(!price||price.providerPriceId!==attempt.provider_price_id||price.amountMinor!==attempt.amount_minor)return null;
 if(snapshot.checkoutId!==attempt.id||snapshot.sessionId!==attempt.provider_session_id||snapshot.workspaceId!==attempt.workspace_id)return null;
 if(![snapshot.eventId,snapshot.customerId,snapshot.subscriptionId,snapshot.paymentId].every(validId))return null;
 if(snapshot.mode!=='subscription'||snapshot.status!=='active'||snapshot.paymentStatus!=='paid'||snapshot.initialPayment!==true)return null;
 if(snapshot.priceId!==price.providerPriceId||snapshot.quantity!==1||snapshot.currency!=='USD'||snapshot.interval!=='month'||snapshot.amountPaidMinor!==price.amountMinor)return null;
 if(!Number.isSafeInteger(snapshot.paidAt)||snapshot.paidAt<attempt.created_at||snapshot.paidAt>now)return null;
 if(!Number.isSafeInteger(snapshot.periodEnd)||snapshot.periodEnd<=now||snapshot.periodEnd>snapshot.paidAt+32*86400)return null;
 return {eventId:snapshot.eventId,attemptId:attempt.id,workspaceId:attempt.workspace_id,sessionId:snapshot.sessionId,customerId:snapshot.customerId,subscriptionId:snapshot.subscriptionId,paymentId:snapshot.paymentId,plan:price.plan,priceId:price.providerPriceId,amountMinor:price.amountMinor,paidAt:snapshot.paidAt,periodEnd:snapshot.periodEnd};
}


// Trusted adapter only: caller must verify the webhook signature and retrieve
// current provider state. A rejected paid checkout requires reconciliation.
export async function applyInitialSubscription(db,{snapshot,policy,now}){
 if(!db||!snapshot||!validId(snapshot.checkoutId)||!validId(snapshot.eventId)||!validId(snapshot.paymentId))return {applied:false,reason:'invalid_snapshot'};
 const existing=await db.prepare("SELECT a.attempt_id,a.payment_id,a.customer_id,a.subscription_id,c.workspace_id,c.provider_session_id FROM initial_subscription_activations a JOIN checkout_attempts c ON c.id=a.attempt_id WHERE a.attempt_id=?").bind(snapshot.checkoutId).first();
 if(existing){
  const match=existing.payment_id===snapshot.paymentId&&existing.customer_id===snapshot.customerId&&existing.subscription_id===snapshot.subscriptionId&&existing.workspace_id===snapshot.workspaceId&&existing.provider_session_id===snapshot.sessionId;
  return {applied:false,reason:match?'already_applied':'reconciliation_required'};
 }
 const attempt=await db.prepare("SELECT id,workspace_id,state,plan_key,provider_price_id,provider_session_id,amount_minor,created_at FROM checkout_attempts WHERE id=?").bind(snapshot.checkoutId).first();
 const activation=validateInitialSubscription({attempt,snapshot,policy,now});
 if(!activation)return {applied:false,reason:'reconciliation_required'};
 // One statement and its database triggers either apply every change or none.
 // Never acknowledge an insert error as successful payment processing.
 const result=await db.prepare("INSERT INTO initial_subscription_activations(attempt_id,event_id,payment_id,customer_id,subscription_id,paid_at,period_end,activated_at) VALUES(?,?,?,?,?,?,?,?) RETURNING attempt_id,event_id,payment_id").bind(activation.attemptId,activation.eventId,activation.paymentId,activation.customerId,activation.subscriptionId,activation.paidAt,activation.periodEnd,now).run();
 if(!confirmedBillingWrite(result,{attempt_id:activation.attemptId,event_id:activation.eventId,payment_id:activation.paymentId}))throw Error('Subscription activation requires reconciliation');
 return {applied:true};
}
