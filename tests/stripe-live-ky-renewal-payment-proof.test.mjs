import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyKyUnpaidDefaultInvoicePayment} from '../server-preparation/stripe-live-ky-renewal-payment-proof.js';
const make=()=>({invoiceId:'in_renewal',customerId:'cus_fixture',grossMinor:2014,paymentMethodId:'pm_fixture',
 invoicePayments:{object:'list',url:'/v1/invoice_payments',has_more:false,data:[{object:'invoice_payment',id:'inpay_fixture',livemode:true,invoice:'in_renewal',
  is_default:true,amount_requested:2014,amount_paid:null,currency:'usd',status:'open',status_transitions:{paid_at:null,canceled_at:null},
  payment:{type:'payment_intent',payment_intent:'pi_fixture'}}]},
 paymentIntent:{object:'payment_intent',id:'pi_fixture',livemode:true,customer:'cus_fixture',currency:'usd',amount:2014,amount_received:0,amount_capturable:0,latest_charge:null,
  capture_method:'automatic',confirmation_method:'automatic',payment_method_types:['card'],status:'requires_payment_method',payment_method:null},
 paymentMethod:{object:'payment_method',id:'pm_fixture',livemode:true,customer:'cus_fixture',type:'card'}});
test('single exact default unpaid invoice payment and saved card produce proof only, never payment permission',()=>{
 const a=make();assert.deepEqual(verifyKyUnpaidDefaultInvoicePayment(a),{verified:true,paymentAllowed:false,invoicePaymentId:'inpay_fixture',paymentId:'pi_fixture'});
 a.paymentIntent.status='requires_confirmation';a.paymentIntent.payment_method='pm_fixture';assert.equal(verifyKyUnpaidDefaultInvoicePayment(a).verified,true);
});
test('wrong invoice, competing or prior payment, wrong card or provider mode, partial amounts and ambiguous intent all block',()=>{
 const variants=[
  a=>a.invoicePayments.has_more=true,a=>a.invoicePayments.data.push({...a.invoicePayments.data[0],id:'inpay_second'}),
  a=>a.invoicePayments.data[0].invoice='in_other',a=>a.invoicePayments.data[0].is_default=false,a=>a.invoicePayments.data[0].status='paid',
  a=>a.invoicePayments.data[0].amount_paid=1,a=>a.invoicePayments.data[0].amount_requested=2013,
  a=>a.invoicePayments.data[0].livemode=false,a=>a.invoicePayments.data[0].payment.payment_intent='pi_other',
  a=>a.paymentIntent.livemode=false,a=>a.paymentIntent.status='requires_action',a=>a.paymentIntent.status='processing',a=>a.paymentIntent.status='succeeded',
  a=>a.paymentIntent.amount_received=1,a=>a.paymentIntent.amount_capturable=1,a=>a.paymentIntent.latest_charge='ch_prior',
  a=>a.paymentIntent.amount=2013,a=>a.paymentIntent.customer='cus_other',a=>a.paymentIntent.payment_method='pm_other',
  a=>a.paymentIntent.payment_method_types=['card','us_bank_account'],a=>a.paymentMethod.livemode=false,a=>a.paymentMethod.customer='cus_other',
  a=>a.paymentMethod.id='pm_other',a=>a.paymentMethod.type='us_bank_account'
 ];
 for(const edit of variants){const a=make();edit(a);assert.deepEqual(verifyKyUnpaidDefaultInvoicePayment(a),{verified:false,paymentAllowed:false});}
});
