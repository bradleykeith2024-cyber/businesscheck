import {confirmedBillingWrite} from './billing-write-confirmation.js';
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(value);

// Internal platform-admin workflow only. Actor and request time must come
// from an authenticated administrator and a recorded customer request.
export async function approveSatisfactionRefund(db,{reviewId,actor,requestedAt,now}){
 if(!db||!validId(reviewId)||!validId(actor)||!Number.isSafeInteger(requestedAt)||requestedAt<0||!Number.isSafeInteger(now)||now<requestedAt)throw Error('Invalid refund approval');
 const result=await db.prepare("INSERT INTO satisfaction_refund_approvals(review_id,approved_by,requested_at,approved_at) VALUES(?,?,?,?) RETURNING review_id,approved_by").bind(reviewId,actor,requestedAt,now).run();
 if(!confirmedBillingWrite(result,{review_id:reviewId,approved_by:actor}))throw Error('Refund approval requires review');
 return {approved:true};
}

// The provider adapter must verify the webhook and retrieve current refund,
// payment and cancelled subscription state. Never accept a browser payload.
export function validateSatisfactionCompletion({record,snapshot,now}){
 if(!record||!snapshot||!Number.isSafeInteger(now)||now<0)return null;
 if(![snapshot.eventId,snapshot.refundId,snapshot.paymentId,snapshot.customerId,snapshot.subscriptionId].every(validId))return null;
 if(record.status!=='approved'||record.reason_category!=='satisfaction'||snapshot.refundStatus!=='succeeded'||snapshot.subscriptionStatus!=='cancelled')return null;
 if(snapshot.paymentId!==record.provider_payment_id||snapshot.customerId!==record.customer_id||snapshot.subscriptionId!==record.subscription_id||snapshot.workspaceId!==record.workspace_id)return null;
 if(snapshot.currency!=='USD'||!Number.isSafeInteger(record.gross_minor)||record.gross_minor<=0||record.refunded_minor!==0||snapshot.refundedMinor!==record.gross_minor||snapshot.refundAmountMinor!==record.gross_minor)return null;
 if(!Number.isSafeInteger(snapshot.completedAt)||!Number.isSafeInteger(record.approved_at)||snapshot.completedAt<record.approved_at||snapshot.completedAt>now)return null;
 return {reviewId:record.id,eventId:snapshot.eventId,refundId:snapshot.refundId,paymentId:snapshot.paymentId,accountId:record.account_id,amountMinor:record.gross_minor,completedAt:snapshot.completedAt};
}
export async function completeSatisfactionRefund(db,{snapshot,now}){
 if(!db||!snapshot||!validId(snapshot.paymentId)||!validId(snapshot.refundId)||!validId(snapshot.eventId))return {applied:false,reason:'invalid_snapshot'};
 const prior=await db.prepare("SELECT c.provider_refund_id,c.amount_minor,c.completed_at,i.customer_id,i.subscription_id,a.workspace_id FROM satisfaction_refund_completions c JOIN initial_subscription_activations i ON i.payment_id=c.payment_id JOIN checkout_attempts a ON a.id=i.attempt_id WHERE c.payment_id=?").bind(snapshot.paymentId).first();
 if(prior){
  const match=prior.provider_refund_id===snapshot.refundId&&prior.amount_minor===snapshot.refundAmountMinor&&prior.completed_at===snapshot.completedAt&&prior.customer_id===snapshot.customerId&&prior.subscription_id===snapshot.subscriptionId&&prior.workspace_id===snapshot.workspaceId;
  return {applied:false,reason:match?'already_applied':'reconciliation_required'};
 }
 const record=await db.prepare("SELECT r.id,r.status,r.reason_category,r.provider_payment_id,r.workspace_id,ap.approved_at,i.customer_id,i.subscription_id,a.account_id,p.gross_minor,p.refunded_minor FROM refund_reviews r JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id JOIN initial_subscription_activations i ON i.payment_id=r.provider_payment_id JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=r.workspace_id JOIN payment_ledger p ON p.provider_payment_id=i.payment_id AND p.workspace_id=r.workspace_id WHERE r.provider_payment_id=?").bind(snapshot.paymentId).first();
 const result=validateSatisfactionCompletion({record,snapshot,now});
 if(!result)return {applied:false,reason:'reconciliation_required'};
 const write=await db.prepare("INSERT INTO satisfaction_refund_completions(review_id,event_id,provider_refund_id,payment_id,account_id,amount_minor,completed_at,recorded_at) VALUES(?,?,?,?,?,?,?,?) RETURNING review_id,event_id,provider_refund_id,payment_id").bind(result.reviewId,result.eventId,result.refundId,result.paymentId,result.accountId,result.amountMinor,result.completedAt,now).run();
 if(!confirmedBillingWrite(write,{review_id:result.reviewId,event_id:result.eventId,provider_refund_id:result.refundId,payment_id:result.paymentId}))throw Error('Refund completion requires reconciliation');
 return {applied:true};
}
