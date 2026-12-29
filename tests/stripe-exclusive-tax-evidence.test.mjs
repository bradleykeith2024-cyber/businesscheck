import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyExclusiveTaxEvidence as verify} from '../server-preparation/stripe-exclusive-tax-evidence.js';
const list=x=>({has_more:false,data:[x]});
function fixture({base=1900,tax=114,region='KY',reason='standard_rated',initial=true}={}){
 const gross=base+tax;
 const price={id:base===1900?'price_business_fixture':'price_pro_fixture',unit_amount:base,currency:'usd',tax_behavior:'exclusive'};
 const address={country:'US',state:region,postal_code:'42501',line1:'Fictional address'};
 const taxLine={type:'tax_rate_details',amount:tax,taxable_amount:base,tax_behavior:'exclusive',taxability_reason:reason,tax_rate_details:{tax_rate:'txr_fixture'}};
 const complete={enabled:true,status:'complete',liability:{type:'self'}};
 const subscription={id:'sub_fixture',customer:'cus_fixture',latest_invoice:'in_fixture',automatic_tax:{enabled:true,liability:{type:'self'}},default_tax_rates:[],items:list({id:'si_fixture',quantity:1,price:{...price}})};
 const invoice={id:'in_fixture',customer:'cus_fixture',parent:{type:'subscription_details',subscription_details:{subscription:'sub_fixture'}},
  automatic_tax:{...complete},currency:'usd',billing_reason:initial?'subscription_create':'subscription_cycle',status:'paid',
  subtotal:base,subtotal_excluding_tax:base,total_excluding_tax:base,total:gross,amount_due:gross,amount_paid:gross,amount_remaining:0,
  pre_payment_credit_notes_amount:0,post_payment_credit_notes_amount:0,customer_address:{...address},customer_shipping:null,
  shipping_cost:null,amount_shipping:0,starting_balance:0,ending_balance:0,customer_tax_exempt:'none',default_tax_rates:[],
  total_discount_amounts:[],total_pretax_credit_amounts:[],total_taxes:[structuredClone(taxLine)],
  lines:list({quantity:1,amount:base,pricing:{price_details:{price:price.id}},parent:{type:'subscription_item_details',subscription_item_details:{proration:false,subscription_item:'si_fixture'}},taxes:[structuredClone(taxLine)],discount_amounts:[],pretax_credit_amounts:[]})};
 const checkoutSession=initial?{invoice:'in_fixture',subscription:'sub_fixture',customer:'cus_fixture',automatic_tax:{...complete},mode:'subscription',status:'complete',payment_status:'paid',currency:'usd',amount_subtotal:base,amount_total:gross,total_details:{amount_tax:tax,amount_discount:0,amount_shipping:0},customer_details:{address:{...address},tax_exempt:'none'},shipping_cost:null,shipping_details:null}:null;
 return {price,invoice,subscription,checkoutSession,initial,reviewedCollectionRegions:[{country:"US",region:"KY"}],reviewedZeroTaxRules:[]};
}
test('both catalog plans distinguish base, automatic tax and gross (hypothetical KY fixtures, not a tax calculation)',()=>{
 for(const [base,tax] of [[1900,114],[4900,294]]){
  const f=fixture({base,tax});const actual=verify(f);
  assert.deepEqual(actual,{invoiceId:'in_fixture',baseMinor:base,taxMinor:tax,grossMinor:base+tax,currency:'USD',country:'US',region:'KY',taxabilityReasons:['standard_rated'],taxMode:'stripe_automatic_exclusive'});
  assert.ok(!JSON.stringify(actual).includes('42501'));assert.ok(!JSON.stringify(actual).includes('Fictional address'));
 }
});
test('renewal uses fresh invoice tax rather than the original charge amount',()=>{
 const f=fixture({base:4900,tax:343,region:'IN',initial:false});
 assert.equal(verify(f),null); // Kentucky registration is not authority to collect Indiana tax.
 f.reviewedCollectionRegions.push({country:'US',region:'IN'}); // Synthetic separately reviewed region.
 assert.equal(verify(f)?.grossMinor,5243);
 assert.equal(verify(f)?.region,'IN');
 const s=fixture();f.checkoutSession=s.checkoutSession;
 assert.equal(verify(f),null);
});
test('zero tax is never implicitly approved, including an unregistered jurisdiction',()=>{
 for(const reason of ['not_collecting','not_subject_to_tax','zero_rated']){
  const f=fixture({tax:0,reason,region:'OR'});
  assert.equal(verify(f),null);
  f.reviewedZeroTaxRules=[{country:'US',region:'CA',reason}];
  assert.equal(verify(f),null);
  f.reviewedZeroTaxRules=[{country:'US',region:'OR',reason}];
  assert.equal(verify(f)?.taxMinor,0);
 }
 for(const reason of ['customer_exempt','reverse_charge','not_supported','not_available']){
  const f=fixture({tax:0,reason});
  f.reviewedZeroTaxRules=[{country:'US',region:'KY',reason}];
  assert.equal(verify(f),null);
 }
});
test('requires complete tax calculation, exclusive approved price and exact matching provider amounts',()=>{
 const changes=[
  f=>{f.invoice.automatic_tax.status='requires_location_inputs'},
  f=>{f.checkoutSession.automatic_tax.enabled=false},
  f=>{f.subscription.automatic_tax.enabled=false},
  f=>{f.invoice.automatic_tax.liability={type:'account'}},
  f=>{f.price.tax_behavior='inclusive'},
  f=>{f.price.unit_amount=1500},
  f=>{f.invoice.total_excluding_tax=1800},
  f=>{f.invoice.total=1900},
  f=>{f.invoice.amount_due=1900},
  f=>{f.invoice.amount_paid=2013},
  f=>{f.checkoutSession.amount_total=1900},
  f=>{f.checkoutSession.total_details.amount_tax=0},
  f=>{f.invoice.total_taxes[0].amount=-1},
  f=>{f.invoice.total_taxes[0].taxable_amount=Number.MAX_SAFE_INTEGER},
  f=>{f.invoice.total_taxes[0].taxability_reason='not_supported'},
  f=>{f.invoice.total_taxes[0].tax_rate_details.tax_rate='txr_other'},
  f=>{f.invoice.total_taxes[0].tax_behavior='inclusive'},
  f=>{f.invoice.lines.data[0].taxes[0].amount=1},
  f=>{f.invoice.total_taxes=null},
  f=>{f.invoice.total_taxes=[]},
  f=>{f.invoice.total_taxes.push(structuredClone(f.invoice.total_taxes[0]))}
 ];
 for(const [i,change] of changes.entries()){const f=fixture();change(f);assert.equal(verify(f),null,'case '+i);}
});
test('rejects unsupported discounts, credits, partial, multi-line, shipping, location and identity combinations',()=>{
 const changes=[
  f=>{f.invoice.total_discount_amounts=[{amount:1}]},
  f=>{f.invoice.starting_balance=-1},
  f=>{f.invoice.ending_balance=-1},
  f=>{f.invoice.amount_remaining=1},
  f=>{f.invoice.post_payment_credit_notes_amount=1},
  f=>{f.invoice.lines.data.push(f.invoice.lines.data[0])},
  f=>{f.invoice.lines.has_more=true},
  f=>{f.invoice.lines.data[0].parent.subscription_item_details.proration=true},
  f=>{f.invoice.customer_shipping={address:{country:'US',state:'NY'}}},
  f=>{f.checkoutSession.total_details.amount_shipping=1},
  f=>{f.invoice.customer_address.postal_code='bad'},
  f=>{f.checkoutSession.customer_details.address.postal_code='12345'},
  f=>{f.checkoutSession.customer_details.address.state='CA'},
  f=>{f.invoice.customer_address.country='CA'},
  f=>{f.invoice.customer_tax_exempt='exempt'},
  f=>{f.checkoutSession.invoice='in_other'},
  f=>{f.invoice.customer='cus_other'},
  f=>{f.invoice.lines.data[0].pricing.price_details.price='price_other'},
  f=>{f.subscription.items.data[0].price.tax_behavior='inclusive'},
  f=>{f.invoice.billing_reason='subscription_cycle'},
  f=>{f.invoice.status='open'}
 ];
 for(const [i,change] of changes.entries()){const f=fixture();change(f);assert.equal(verify(f),null,'case '+i);}
});
test('multiple distinct exclusive tax components reconcile without assuming one fixed rate',()=>{
 const f=fixture({tax:114});
 const second={...structuredClone(f.invoice.total_taxes[0]),amount:19,tax_rate_details:{tax_rate:'txr_fixture_local'}};
 f.invoice.total_taxes.push(second);f.invoice.lines.data[0].taxes.unshift(structuredClone(second));
 f.invoice.total=f.invoice.amount_due=f.invoice.amount_paid=f.checkoutSession.amount_total=2033;
 f.checkoutSession.total_details.amount_tax=133;
 assert.equal(verify(f)?.taxMinor,133);
 f.invoice.lines.data[0].taxes[0].tax_rate_details.tax_rate='txr_mismatch';
 assert.equal(verify(f),null);
});

import {verifyLiveStripeTaxedInvoicePayment,verifySandboxStripeTaxedInvoicePayment,verifyLiveStripeInvoicePayment} from '../server-preparation/stripe-initial-payment.js';
function paymentFixture({live=true,initial=true,base=1900,tax=114}={}){
 const f=fixture({base,tax,initial});
 const now=1800000000,sub=f.subscription,inv=f.invoice,gross=base+tax;
 Object.assign(sub,{object:'subscription',livemode:live,status:'active'});
 Object.assign(sub.items.data[0],{current_period_start:now,current_period_end:now+2592000});
 Object.assign(sub.items.data[0].price,{livemode:live,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}});
 Object.assign(inv,{object:'invoice',livemode:live});
 inv.lines.data[0].period={start:now,end:now+2592000};
 if(initial)Object.assign(f.checkoutSession,{object:'checkout.session',id:live?'cs_live_fixture':'cs_test_fixture',livemode:live});
 const records={
  'invoice_payments?invoice=in_fixture&limit=2&status=paid':list({object:'invoice_payment',livemode:live,invoice:inv.id,status:'paid',currency:'usd',amount_paid:gross,payment:{type:'payment_intent',payment_intent:'pi_fixture'},status_transitions:{paid_at:now}}),
  'payment_intents/pi_fixture':{object:'payment_intent',id:'pi_fixture',livemode:live,status:'succeeded',customer:inv.customer,currency:'usd',amount_received:gross,latest_charge:'ch_fixture'},
  'charges/ch_fixture':{object:'charge',id:'ch_fixture',livemode:live,payment_intent:'pi_fixture',customer:inv.customer,currency:'usd',amount:gross,amount_captured:gross,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}}
 };
 const reads=[];
 const args={get:async path=>{reads.push(path);assert.ok(records[path],path);return records[path]},sub,inv,invoiceId:inv.id,customerId:inv.customer,billingReason:inv.billing_reason};
 const options={expectedPriceId:f.price.id,expectedBaseMinor:base,checkoutSession:f.checkoutSession,reviewedCollectionRegions:f.reviewedCollectionRegions,reviewedZeroTaxRules:[]};
 return {f,records,reads,args,options,run:()=> (live?verifyLiveStripeTaxedInvoicePayment:verifySandboxStripeTaxedInvoicePayment)(args,options)};
}
test('separate taxed-payment verifier reconstructs full captured gross for both modes, initial and renewal',async()=>{
 for(const live of [true,false])for(const initial of [true,false]){
  const f=paymentFixture({live,initial,base:4900,tax:294});
  const result=await f.run();
  assert.equal(result?.amountPaidMinor,5194);assert.equal(result?.taxEvidence.baseMinor,4900);
  assert.equal(result?.taxEvidence.taxMinor,294);assert.equal(f.reads.length,3);
 }
});
test('taxed verifier refuses mismatched catalog, partial or disputed charge, wrong invoice payment and cross-mode session',async()=>{
 for(const change of [
  f=>{f.options.expectedBaseMinor=4900},f=>{f.options.expectedPriceId='price_wrong'},
  f=>{f.options.checkoutSession.livemode=false},f=>{f.options.checkoutSession.id='cs_test_fixture'},
  f=>{f.records['invoice_payments?invoice=in_fixture&limit=2&status=paid'].data[0].amount_paid=1900},
  f=>{f.records['invoice_payments?invoice=in_fixture&limit=2&status=paid'].data[0].invoice='in_wrong'},
  f=>{f.records['payment_intents/pi_fixture'].amount_received=1900},
  f=>{f.records['charges/ch_fixture'].amount_captured=1900},
  f=>{f.records['charges/ch_fixture'].refunded=true},
  f=>{f.records['charges/ch_fixture'].disputed=true}
 ]){
  const f=paymentFixture();change(f);assert.equal(await f.run(),null);
 }
 const f=paymentFixture();
 assert.equal(await verifyLiveStripeInvoicePayment(f.args),null);
 assert.equal(f.reads.length,0);
});

test('positive collection and zero-tax cases require distinct reviewed jurisdiction evidence',()=>{
 const f=fixture();
 f.reviewedCollectionRegions=[];assert.equal(verify(f),null);
 f.reviewedCollectionRegions=[{country:'US',region:'IN'}];assert.equal(verify(f),null);
 f.reviewedCollectionRegions=[{country:'US',region:'KY'}];assert.equal(verify(f)?.taxMinor,114);
 const z=fixture({tax:0,reason:'not_collecting'});
 z.reviewedZeroTaxRules=[{country:'US',region:'KY',reason:'not_collecting'}];
 assert.equal(verify(z),null); // active collection registration cannot be silently skipped
});
