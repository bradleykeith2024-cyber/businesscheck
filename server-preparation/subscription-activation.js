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
