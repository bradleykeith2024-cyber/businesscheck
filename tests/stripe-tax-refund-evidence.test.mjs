import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyFullTaxedRefund as verify} from '../server-preparation/stripe-tax-refund-evidence.js';
function fixture({live=false,tax=174,base=2900}={}){
 const gross=base+tax,now=1800000000;
 const record={kind:'initial',invoice_id:'in_fixture',customer_id:'cus_fixture',subscription_id:'sub_fixture',payment_id:'pi_fixture',base_minor:base,tax_minor:tax,gross_minor:gross,currency:'USD',paid_at:now-60,refunded_minor:0};
 const invoice={object:'invoice',livemode:live,id:record.invoice_id,customer:record.customer_id,parent:{subscription_details:{subscription:record.subscription_id}},billing_reason:'subscription_create',status:'paid',currency:'usd',automatic_tax:{enabled:true},subtotal_excluding_tax:base,total_excluding_tax:base,total:gross,amount_paid:gross,post_payment_credit_notes_amount:0,pre_payment_credit_notes_amount:0};
 const paymentIntent={object:'payment_intent',livemode:live,id:record.payment_id,customer:record.customer_id,status:'succeeded',amount_received:gross,currency:'usd',latest_charge:'ch_fixture'};
 const charge={object:'charge',livemode:live,id:'ch_fixture',payment_intent:record.payment_id,customer:record.customer_id,currency:'usd',amount:gross,amount_captured:gross,paid:true,captured:true,disputed:false,refunded:true,amount_refunded:gross,payment_method_details:{type:'card'}};
 const refund={object:'refund',id:'re_fixture',charge:charge.id,payment_intent:record.payment_id,currency:'usd',amount:gross,status:'succeeded',created:now-10};
 const subscription={object:'subscription',livemode:live,id:record.subscription_id,customer:record.customer_id,status:'canceled',ended_at:now-20};
 return {record,invoice,paymentIntent,charge,refund,subscription,live,now};
}
test('full gross including tax in either mode produces monetary evidence but never certifies a tax-report adjustment',()=>{
 for(const live of [true,false])for(const [base,tax] of [[1900,114],[4900,294],[2900,174],[5900,354],[1900,0]]){
  const f=fixture({live,base,tax}),r=verify(f);
  assert.deepEqual(r,{paymentId:'pi_fixture',invoiceId:'in_fixture',refundId:'re_fixture',baseMinor:base,taxMinor:tax,grossMinor:base+tax,currency:'USD',taxReportVerified:false});
 }
});
test('base-only, pending, canceled, failed, disputed, partial, wrong identity or mixed-mode refunds are rejected',()=>{
 for(const mutate of [
  f=>{f.refund.amount=2900},f=>{f.charge.amount_refunded=2900},f=>{f.charge.refunded=false},
  f=>{f.refund.status='pending'},f=>{f.refund.status='failed'},f=>{f.refund.status='canceled'},
  f=>{f.charge.disputed=true},f=>{f.charge.customer='cus_wrong'},f=>{f.refund.charge='ch_wrong'},
  f=>{f.refund.livemode=true},f=>{f.refund.livemode=null},f=>{f.charge.livemode=true},
  f=>{f.paymentIntent.livemode=true},f=>{f.invoice.livemode=true},f=>{f.subscription.livemode=true},f=>{f.paymentIntent.amount_received=2900},f=>{f.subscription.status='active'},
  f=>{f.subscription.ended_at=f.now},f=>{f.record.refunded_minor=1},f=>{f.record.kind='renewal'},
  f=>{f.invoice.post_payment_credit_notes_amount=1},f=>{f.invoice.id='in_wrong'},
  f=>{f.invoice.automatic_tax.enabled=false},f=>{f.record.gross_minor=2900},f=>{f.refund.created=f.now+1}
 ]){const f=fixture();mutate(f);assert.equal(verify(f),null);}
});
