import {confirmedBillingWrite} from './billing-write-confirmation.js';
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);
const kinds=['payment_failed','cancel_scheduled','cancel_reversed','ended'];

// Only a trusted adapter that verifies signatures and obtains current provider
// state may invoke this. No payment or refund is initiated here.
export function validateSubscriptionNotice({billing,snapshot,now}){
 if(!billing||!snapshot||!Number.isSafeInteger(now)||now<0||billing.status!=='active')return null;
 if(![snapshot.eventId,snapshot.customerId,snapshot.subscriptionId].every(validId)||!kinds.includes(snapshot.kind))return null;
 if(snapshot.workspaceId!==billing.workspace_id||snapshot.customerId!==billing.provider_customer_id||snapshot.subscriptionId!==billing.provider_subscription_id)return null;
 if(!Number.isSafeInteger(billing.period_end)||snapshot.paidPeriodEnd!==billing.period_end)return null;
 if(!Number.isSafeInteger(snapshot.observedAt)||snapshot.observedAt<0||snapshot.observedAt>now)return null;
 if(snapshot.kind==='ended'&&(snapshot.status!=='cancelled'||snapshot.observedAt<billing.period_end))return null;
 if(snapshot.kind==='payment_failed'&&(snapshot.paymentStatus!=='failed'||!['active','past_due','unpaid'].includes(snapshot.status)))return null;
 if(snapshot.kind==='cancel_scheduled'&&(snapshot.cancelAtPeriodEnd!==true||snapshot.status!=='active'))return null;
 if(snapshot.kind==='cancel_reversed'&&(snapshot.cancelAtPeriodEnd!==false||snapshot.status!=='active'))return null;
 return {eventId:snapshot.eventId,workspaceId:billing.workspace_id,customerId:snapshot.customerId,subscriptionId:snapshot.subscriptionId,kind:snapshot.kind,observedAt:snapshot.observedAt,paidPeriodEnd:billing.period_end};
}
export async function applySubscriptionNotice(db,{snapshot,now}){
 if(!db||!snapshot||!validId(snapshot.eventId)||!validId(snapshot.subscriptionId))return {applied:false,reason:'invalid_snapshot'};
 const prior=await db.prepare("SELECT * FROM subscription_notices WHERE event_id=?").bind(snapshot.eventId).first();
 if(prior){
  const match=prior.workspace_id===snapshot.workspaceId&&prior.customer_id===snapshot.customerId&&prior.subscription_id===snapshot.subscriptionId&&prior.kind===snapshot.kind&&prior.observed_at===snapshot.observedAt&&prior.paid_period_end===snapshot.paidPeriodEnd;
  return {applied:false,reason:match?'already_applied':'reconciliation_required'};
 }
 const billing=await db.prepare("SELECT workspace_id,provider_customer_id,provider_subscription_id,status,period_end FROM billing_accounts WHERE provider_subscription_id=?").bind(snapshot.subscriptionId).first();
 const notice=validateSubscriptionNotice({billing,snapshot,now});
 if(!notice)return {applied:false,reason:'reconciliation_required'};
 const result=await db.prepare("INSERT INTO subscription_notices(event_id,workspace_id,customer_id,subscription_id,kind,observed_at,recorded_at,paid_period_end) VALUES(?,?,?,?,?,?,?,?) RETURNING event_id,workspace_id,kind").bind(notice.eventId,notice.workspaceId,notice.customerId,notice.subscriptionId,notice.kind,notice.observedAt,now,notice.paidPeriodEnd).run();
 if(!confirmedBillingWrite(result,{event_id:notice.eventId,workspace_id:notice.workspaceId,kind:notice.kind}))throw Error('Subscription notice requires reconciliation');
 return {applied:true};
}
