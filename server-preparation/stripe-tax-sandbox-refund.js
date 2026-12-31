// Isolated reconciliation candidate. Never issues a refund,
// cancels a subscription, completes a review, or releases a restriction/reserve.
// The actual Stripe Tax report adjustment remains a separate review gate.
import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
import {verifyFullTaxedRefund} from './stripe-tax-refund-evidence.js';
import {controlledTaxPair,taxSandboxReader,stripeId} from './stripe-tax-sandbox-checkout.js';
import {sandboxMarkerVerified} from './sandbox-access.js';
import {isSandboxOrigin} from './stripe-return-url.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
const stop=reason=>({verified:false,reason});
export async function reconcileTaxSandboxRefund({db,origin,enabled,pairs,rawBody,signature,webhookSecret,secret,expectedAccountId,now,fetcher=fetch,recordObservation=false}){
 try{
  if(enabled!==true||!isSandboxOrigin(origin))return stop('sandbox_disabled');
  const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
  if(!event)return stop('invalid_signature');
  if(!['refund.created','refund.updated'].includes(event.type)||!stripeId(event.data.object.id,'re_'))return stop('unsupported_event');
  if(!await sandboxMarkerVerified(db,origin))return stop('sandbox_disabled');
  const get=await taxSandboxReader({secret,expectedAccountId,fetcher});
  const refund=await get('refunds/'+event.data.object.id);
  if(refund?.object!=='refund'||refund.id!==event.data.object.id||!stripeId(refund.payment_intent,'pi_')||!stripeId(refund.charge,'ch_'))return stop('reconciliation_required');
  const record=await db.prepare(`SELECT t.*,p.refunded_minor,q.review_id,q.account_id,q.workspace_id,ap.approved_at,ap.approved_by
   FROM subscription_tax_payments t JOIN checkout_attempts a ON a.id=t.attempt_id
   JOIN checkout_tax_modes m ON m.attempt_id=a.id JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id
   JOIN customer_refund_requests q ON q.payment_id=t.payment_id AND q.account_id=a.account_id AND q.workspace_id=a.workspace_id
   JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=q.payment_id AND r.workspace_id=q.workspace_id
   JOIN satisfaction_refund_approvals ap ON ap.review_id=q.review_id AND ap.requested_at=q.requested_at
   JOIN billing_accounts b ON b.workspace_id=a.workspace_id AND b.provider_subscription_id=t.subscription_id AND b.provider_customer_id=t.customer_id
   WHERE t.payment_id=? AND t.kind='initial' AND m.environment='sandbox' AND m.mode='stripe_automatic_exclusive'
   AND substr(a.provider_session_id,1,8)='cs_test_' AND a.state='completed'
   AND p.status='succeeded' AND p.purpose='subscription' AND p.currency='USD' AND p.gross_minor=t.gross_minor AND p.refunded_minor=0
   AND q.category='satisfaction' AND r.reason_category='satisfaction' AND r.status='approved'
   AND ap.approved_by<>q.account_id AND ap.approved_at<=? AND b.period_end=t.period_end AND b.plan_key=a.plan_key AND b.status IN ('active','cancelled')
   AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=t.subscription_id)
   AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=t.payment_id)
   AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations o WHERE o.payment_id=t.payment_id)`).bind(refund.payment_intent,refund.created).first();
  if(!record||!controlledTaxPair(pairs,record.account_id,record.workspace_id)||!stripeId(record.invoice_id,'in_')||!stripeId(record.subscription_id,'sub_'))return stop('reconciliation_required');
  const [invoice,paymentIntent,charge,subscription]=await Promise.all([get('invoices/'+record.invoice_id),get('payment_intents/'+record.payment_id),get('charges/'+refund.charge),get('subscriptions/'+record.subscription_id)]);
  const evidence=verifyFullTaxedRefund({record,invoice,paymentIntent,charge,refund,subscription,live:false,now});
  if(!evidence)return stop('reconciliation_required');
  if(recordObservation===true){
   const prior=await db.prepare('SELECT * FROM sandbox_tax_refund_observations WHERE payment_id=? OR refund_id=?').bind(evidence.paymentId,evidence.refundId).first();
   if(prior){
    if(prior.payment_id!==evidence.paymentId||prior.refund_id!==evidence.refundId||prior.review_id!==record.review_id||prior.invoice_id!==evidence.invoiceId||prior.gross_minor!==evidence.grossMinor||prior.tax_minor!==evidence.taxMinor||prior.base_minor!==evidence.baseMinor)return stop('reconciliation_required');
   }else{
    const w=await db.prepare(`INSERT INTO sandbox_tax_refund_observations(payment_id,review_id,invoice_id,refund_id,event_id,base_minor,tax_minor,gross_minor,observed_at)
    VALUES(?,?,?,?,?,?,?,?,?) RETURNING payment_id,review_id,refund_id,event_id`).bind(evidence.paymentId,record.review_id,evidence.invoiceId,evidence.refundId,event.id,evidence.baseMinor,evidence.taxMinor,evidence.grossMinor,now).run();
    if(!confirmedBillingWrite(w,{payment_id:evidence.paymentId,review_id:record.review_id,refund_id:evidence.refundId,event_id:event.id}))return stop('reconciliation_required');
   }
  }
  return {verified:true,taxReportVerified:false,completionAllowed:false,baseMinor:evidence.baseMinor,taxMinor:evidence.taxMinor,grossMinor:evidence.grossMinor,currency:evidence.currency};
 }catch{return stop('reconciliation_required');}
}
