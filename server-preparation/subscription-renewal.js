import {confirmedBillingWrite} from './billing-write-confirmation.js';
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);

// Accept a current provider snapshot only after signature verification and
// authenticated retrieval. This function does not initiate any charge.
export function validateRenewal({billing,snapshot,now}){
 if(!billing||!snapshot||!Number.isSafeInteger(now)||now<0)return null;
 if(billing.status!=='active'||!['professional','business','business_plus'].includes(billing.plan_key))return null;
 if(![snapshot.eventId,snapshot.paymentId,snapshot.customerId,snapshot.subscriptionId].every(validId))return null;
 if(snapshot.workspaceId!==billing.workspace_id||snapshot.customerId!==billing.provider_customer_id||snapshot.subscriptionId!==billing.provider_subscription_id)return null;
 if(snapshot.status!=='active'||snapshot.paymentStatus!=='paid'||snapshot.mode!=='subscription'||snapshot.initialPayment!==false||snapshot.currency!=='USD'||snapshot.interval!=='month'||snapshot.quantity!==1)return null;
 if(!validId(billing.provider_price_id)||snapshot.priceId!==billing.provider_price_id||!Number.isSafeInteger(billing.amount_minor)||billing.amount_minor<=0||snapshot.amountPaidMinor!==billing.amount_minor)return null;
 if(!Number.isSafeInteger(billing.period_end)||snapshot.periodStart!==billing.period_end||!Number.isSafeInteger(snapshot.periodEnd))return null;
 const length=snapshot.periodEnd-snapshot.periodStart;
 if(length<28*86400||length>32*86400||snapshot.periodEnd<=now)return null;
 if(!Number.isSafeInteger(snapshot.paidAt)||snapshot.paidAt<0||snapshot.paidAt>now||snapshot.paidAt<snapshot.periodStart-7*86400)return null;
 return {eventId:snapshot.eventId,paymentId:snapshot.paymentId,workspaceId:billing.workspace_id,customerId:snapshot.customerId,subscriptionId:snapshot.subscriptionId,plan:billing.plan_key,priceId:snapshot.priceId,amountMinor:snapshot.amountPaidMinor,previousEnd:snapshot.periodStart,periodEnd:snapshot.periodEnd,paidAt:snapshot.paidAt};
}
export async function applyRenewal(db,{snapshot,now}){
 if(!db||!snapshot||!validId(snapshot.paymentId)||!validId(snapshot.eventId)||!validId(snapshot.subscriptionId))return {applied:false,reason:'invalid_snapshot'};
 const prior=await db.prepare("SELECT * FROM subscription_renewals WHERE payment_id=?").bind(snapshot.paymentId).first();
 if(prior){
  const match=prior.subscription_id===snapshot.subscriptionId&&prior.customer_id===snapshot.customerId&&prior.workspace_id===snapshot.workspaceId&&prior.previous_end===snapshot.periodStart&&prior.period_end===snapshot.periodEnd&&prior.amount_minor===snapshot.amountPaidMinor&&prior.price_id===snapshot.priceId;
  return {applied:false,reason:match?'already_applied':'reconciliation_required'};
 }
 const billing=await db.prepare("SELECT b.*,a.provider_price_id,a.amount_minor FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id WHERE b.provider_subscription_id=?").bind(snapshot.subscriptionId).first();
 const r=validateRenewal({billing,snapshot,now});
 if(!r)return {applied:false,reason:'reconciliation_required'};
 const result=await db.prepare("INSERT INTO subscription_renewals(event_id,payment_id,workspace_id,customer_id,subscription_id,plan_key,price_id,amount_minor,previous_end,period_end,paid_at,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING event_id,payment_id").bind(r.eventId,r.paymentId,r.workspaceId,r.customerId,r.subscriptionId,r.plan,r.priceId,r.amountMinor,r.previousEnd,r.periodEnd,r.paidAt,now).run();
 if(!confirmedBillingWrite(result,{event_id:r.eventId,payment_id:r.paymentId}))throw Error('Renewal requires reconciliation');
 return {applied:true};
}
