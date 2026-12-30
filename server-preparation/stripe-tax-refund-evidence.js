// PROPOSAL ONLY. Reconcile provider evidence for a full refund, not a refund
// execution API. No calls to Stripe, no database writes, no entitlement change.
// The caller must authenticate the provider/account, verify the event signature
// and local approval/role/one-attempt rules, and separately verify the Stripe
// Tax report adjustment for the original invoice. Automatic tax reports direct
// charge refunds against a linked invoice/Checkout; never add a second manual
// Tax API reversal merely because an application ledger has not updated.
const id=(s,p)=>typeof s==='string'&&s.startsWith(p)&&/^[A-Za-z0-9_]{1,200}$/.test(s);
const minor=x=>Number.isSafeInteger(x)&&x>=0;
const time=x=>Number.isSafeInteger(x)&&x>=0;
const typed=(x,type,live)=>x?.object===type&&x.livemode===live;

// The trusted durable record is a tax-mode initial subscription payment.
// A previous zero-tax outcome in automatic mode still uses this contract.
// No provider snapshot or request-supplied base amount can replace the ledger.
export function verifyFullTaxedRefund({record,invoice,paymentIntent,charge,refund,subscription,live,now}={}){
 if(typeof live!=='boolean'||!time(now)||record?.kind!=='initial'||
 !id(record.payment_id,'pi_')||!id(record.invoice_id,'in_')||
 !id(record.customer_id,'cus_')||!id(record.subscription_id,'sub_')||
 !minor(record.base_minor)||record.base_minor===0||!minor(record.tax_minor)||!minor(record.gross_minor)||
 record.base_minor+record.tax_minor!==record.gross_minor||record.currency!=='USD'||
 !time(record.paid_at)||record.paid_at>now||record.refunded_minor!==0)return null;
 const gross=record.gross_minor;
 if(!typed(invoice,'invoice',live)||invoice.id!==record.invoice_id||
 invoice.customer!==record.customer_id||invoice.parent?.subscription_details?.subscription!==record.subscription_id||
 invoice.billing_reason!=='subscription_create'||invoice.status!=='paid'||invoice.currency!=='usd'||
 invoice.automatic_tax?.enabled!==true||invoice.subtotal_excluding_tax!==record.base_minor||
 invoice.total_excluding_tax!==record.base_minor||invoice.total!==gross||invoice.amount_paid!==gross||
 invoice.post_payment_credit_notes_amount!==0||invoice.pre_payment_credit_notes_amount!==0)return null;
 if(!typed(paymentIntent,'payment_intent',live)||paymentIntent.id!==record.payment_id||
 paymentIntent.customer!==record.customer_id||paymentIntent.status!=='succeeded'||
 paymentIntent.amount_received!==gross||paymentIntent.currency!=='usd'||
 !id(paymentIntent.latest_charge,'ch_'))return null;
 if(!typed(charge,'charge',live)||charge.id!==paymentIntent.latest_charge||
 charge.payment_intent!==paymentIntent.id||charge.customer!==record.customer_id||
 charge.currency!=='usd'||charge.amount!==gross||charge.amount_captured!==gross||
 charge.paid!==true||charge.captured!==true||charge.disputed!==false||
 charge.refunded!==true||charge.amount_refunded!==gross||charge.payment_method_details?.type!=='card')return null;
 // Stripe Refund omits livemode. The authenticated provider read plus the
 // exact linked charge, intent, invoice and subscription establish mode.
 // If a provider explicitly includes livemode, it must still match.
 if(refund?.object!=='refund'||(Object.hasOwn(refund,'livemode')&&refund.livemode!==live)||!id(refund.id,'re_')||
 refund.charge!==charge.id||refund.payment_intent!==paymentIntent.id||
 refund.currency!=='usd'||refund.amount!==gross||refund.status!=='succeeded'||
 !time(refund.created)||refund.created<record.paid_at||refund.created>now)return null;
 if(!typed(subscription,'subscription',live)||subscription.id!==record.subscription_id||
 subscription.customer!==record.customer_id||subscription.status!=='canceled'||
 !time(subscription.ended_at)||subscription.ended_at<record.paid_at||subscription.ended_at>refund.created)return null;
 // This is evidence of money returned, not evidence the Tax report has
 // posted. A separate reviewed report match remains mandatory before
 // completing the satisfaction-refund record, refund reserve release or
 // restriction. No customer address or raw provider object is returned.
 return {paymentId:record.payment_id,invoiceId:record.invoice_id,refundId:refund.id,baseMinor:record.base_minor,
  taxMinor:record.tax_minor,grossMinor:gross,currency:'USD',taxReportVerified:false};
}
