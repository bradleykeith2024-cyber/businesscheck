// Additional read-only proof before a separately reviewed invoice pay call.
// Stripe automatically creates a default InvoicePayment upon finalization.
// Never initiate a PaymentIntent directly: only the exact invoice may be paid.
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const onlyCard=v=>Array.isArray(v)&&v.length===1&&v[0]==='card';
const no=()=>({verified:false,paymentAllowed:false});
export function verifyKyUnpaidDefaultInvoicePayment({invoiceId,customerId,grossMinor,invoicePayments,paymentIntent,paymentMethodId,paymentMethod}={}){
 try{
  if(!id(invoiceId,'in_')||!id(customerId,'cus_')||!Number.isSafeInteger(grossMinor)||grossMinor<=0||!id(paymentMethodId,'pm_')||
   invoicePayments?.object!=='list'||invoicePayments.url!=='/v1/invoice_payments'||invoicePayments.has_more!==false||
   !Array.isArray(invoicePayments.data)||invoicePayments.data.length!==1)return no();
  const p=invoicePayments.data[0],pi=paymentIntent,pm=paymentMethod;
  if(p?.object!=='invoice_payment'||!id(p.id,'inpay_')||p.livemode!==true||p.invoice!==invoiceId||p.is_default!==true||
   p.amount_requested!==grossMinor||p.amount_paid!==null||p.currency!=='usd'||p.status!=='open'||p.status_transitions?.paid_at!==null||p.status_transitions?.canceled_at!==null||
   p.payment?.type!=='payment_intent'||!id(p.payment.payment_intent,'pi_')||
   pi?.object!=='payment_intent'||pi.id!==p.payment.payment_intent||pi.livemode!==true||pi.customer!==customerId||pi.currency!=='usd'||
   pi.amount!==grossMinor||pi.amount_received!==0||pi.amount_capturable!==0||pi.latest_charge!==null||
   pi.capture_method!=='automatic'||pi.confirmation_method!=='automatic'||!onlyCard(pi.payment_method_types)||
   !['requires_payment_method','requires_confirmation'].includes(pi.status)||
   !(pi.payment_method===null||pi.payment_method===paymentMethodId)||
   pm?.object!=='payment_method'||pm.id!==paymentMethodId||pm.livemode!==true||pm.customer!==customerId||pm.type!=='card')return no();
  return {verified:true,paymentAllowed:false,invoicePaymentId:p.id,paymentId:pi.id};
 }catch{return no();}
}
