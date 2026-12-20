import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
const types=['charge.dispute.created','charge.dispute.updated','charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated'];
const statuses=['warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','prevented'];
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
// Store dispute observations only. A dispute is not proof of fraud, and its
// status does not establish net cash movement or justify an automatic ban.
export async function readStripeDispute({db,event,secret,now,fetcher=fetch}){
 if(!db||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||event?.livemode!==false||!types.includes(event.type)||!valid(event.id,'evt_')||!Number.isSafeInteger(event.created)||!Number.isSafeInteger(now))return null;
 const id=event.data?.object?.id;if(!valid(id,'du_'))return null;
 async function get(path){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Dispute requires reconciliation');return r.json();
 }
 const d=await get('disputes/'+id);
 if(d?.id!==id||d.object!=='dispute'||d.livemode!==false||!valid(d.charge,'ch_')||!valid(d.payment_intent,'pi_')||d.currency!=='usd'||!Number.isSafeInteger(d.amount)||d.amount<=0||!statuses.includes(d.status)||!Number.isSafeInteger(d.created)||d.created>event.created)return null;
 const p=await db.prepare("SELECT provider_payment_id,currency,gross_minor,status FROM payment_ledger WHERE provider_payment_id=?").bind(d.payment_intent).first();
 if(!p||p.provider_payment_id!==d.payment_intent||p.currency!=='USD'||!Number.isSafeInteger(p.gross_minor)||p.gross_minor<d.amount||!['succeeded','disputed'].includes(p.status))return null;
 const c=await get('charges/'+d.charge);
 if(c?.id!==d.charge||c.object!=='charge'||c.livemode!==false||c.payment_intent!==d.payment_intent||c.currency!=='usd'||c.amount_captured!==p.gross_minor||c.captured!==true||c.paid!==true)return null;
 const due=d.evidence_details?.due_by;
 if(due!=null&&(!Number.isSafeInteger(due)||due<0))return null;
 return {eventId:event.id,disputeId:id,paymentId:d.payment_intent,chargeId:d.charge,amountMinor:d.amount,status:d.status,dueAt:due||null,eventAt:event.created,observedAt:now};
}
export async function reconcileStripeDispute({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 const prior=await db.prepare('SELECT event_id FROM payment_dispute_observations WHERE event_id=?').bind(event.id).first();
 if(prior)return {applied:false,reason:'already_applied'};
 const s=await readStripeDispute({db,event,secret,now,fetcher});
 if(!s)return {applied:false,reason:'reconciliation_required'};
 const r=await db.prepare("INSERT INTO payment_dispute_observations(event_id,dispute_id,payment_id,charge_id,amount_minor,currency,provider_status,due_at,event_at,observed_at) VALUES(?,?,?,?,?,'USD',?,?,?,?) RETURNING event_id,dispute_id,payment_id").bind(s.eventId,s.disputeId,s.paymentId,s.chargeId,s.amountMinor,s.status,s.dueAt,s.eventAt,s.observedAt).run();
 if(!confirmedBillingWrite(r,{event_id:s.eventId,dispute_id:s.disputeId,payment_id:s.paymentId}))throw Error('Dispute requires reconciliation');
 return {applied:true};
}
