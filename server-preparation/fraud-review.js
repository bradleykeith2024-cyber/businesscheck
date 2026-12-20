import {confirmedBillingWrite} from './billing-write-confirmation.js';
const id=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const categories=['payment_fraud','account_abuse','other'];
// Internal service: a future platform-admin endpoint must supply its own
// authenticated principal and server-controlled authorizer, never request values.
export async function createFraudReview(db,{principal,authorizeAdmin,reviewId,accountId,evidenceRef,category,now}){
 if(!principal||!id(principal.accountId)||typeof authorizeAdmin!=='function'||await authorizeAdmin(principal)!==true)throw Error('Forbidden');
 if(!id(reviewId)||!id(accountId)||!id(evidenceRef)||!categories.includes(category)||!Number.isSafeInteger(now)||now<0)throw Error('Invalid review');
 const result=await db.prepare("INSERT INTO fraud_reviews(id,account_id,evidence_ref,category,created_at) VALUES(?,?,?,?,?)").bind(reviewId,accountId,evidenceRef,category,now).run();
 if(!result.success||result.meta?.changes!==1)throw Error('Review creation failed');
 return {created:true};
}
export async function decideFraudReview(db,{principal,authorizeAdmin,reviewId,outcome,now}){
 if(!principal||!id(principal.accountId)||typeof authorizeAdmin!=='function'||await authorizeAdmin(principal)!==true)throw Error('Forbidden');
 if(!id(reviewId)||!['confirmed','dismissed'].includes(outcome)||!Number.isSafeInteger(now)||now<0)throw Error('Invalid decision');
 const result=await db.prepare("INSERT INTO fraud_review_decisions(review_id,actor_id,outcome,decided_at) VALUES(?,?,?,?) RETURNING review_id,actor_id,outcome").bind(reviewId,principal.accountId,outcome,now).run();
 if(!confirmedBillingWrite(result,{review_id:reviewId,actor_id:principal.accountId,outcome}))throw Error('Decision failed');
 return {recorded:true};
}
