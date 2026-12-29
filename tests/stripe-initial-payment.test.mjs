import test from 'node:test';
import assert from 'node:assert/strict';
import {readInitialStripePayment,reconcileInitialStripeEvent} from '../server-preparation/stripe-initial-payment.js';
import {readStripeRenewal} from '../server-preparation/stripe-renewal.js';
const now=1800000000,secret='sk_test_example';
const event={id:'evt_test',livemode:false,type:'checkout.session.completed',data:{object:{id:'cs_test_example'}}};
const meta={checkout_id:'attempt1',workspace_id:'w1',purpose:'subscription'};
const list=x=>({has_more:false,data:[x]});
function fixture(){
 const objects={
 '/v1/checkout/sessions/cs_test_example':{id:'cs_test_example',object:'checkout.session',livemode:false,mode:'subscription',status:'complete',payment_status:'paid',currency:'usd',customer:'cus_1',subscription:'sub_1',invoice:'in_1',client_reference_id:'attempt1',metadata:meta,amount_total:1500,amount_subtotal:1500},
 '/v1/subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:false,status:'active',customer:'cus_1',latest_invoice:'in_1',metadata:meta,items:list({id:'si_1',quantity:1,current_period_start:now,current_period_end:now+2592000,price:{id:'price_1',livemode:false,currency:'usd',unit_amount:1500,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}})},
 '/v1/invoices/in_1':{id:'in_1',object:'invoice',livemode:false,customer:'cus_1',parent:{type:'subscription_details',subscription_details:{subscription:'sub_1'}},billing_reason:'subscription_create',status:'paid',currency:'usd',amount_paid:1500,total:1500,amount_remaining:0,post_payment_credit_notes_amount:0,lines:list({amount:1500,quantity:1,parent:{subscription_item_details:{subscription_item:'si_1',proration:false}},pricing:{price_details:{price:'price_1'}},period:{start:now,end:now+2592000}})},
 '/v1/invoice_payments':list({object:'invoice_payment',livemode:false,invoice:'in_1',status:'paid',currency:'usd',amount_paid:1500,payment:{type:'payment_intent',payment_intent:'pi_1'},status_transitions:{paid_at:now}}),
 '/v1/payment_intents/pi_1':{id:'pi_1',object:'payment_intent',livemode:false,status:'succeeded',customer:'cus_1',currency:'usd',amount_received:1500,latest_charge:'ch_1'},
 '/v1/charges/ch_1':{id:'ch_1',object:'charge',livemode:false,payment_intent:'pi_1',customer:'cus_1',currency:'usd',amount:1500,amount_captured:1500,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}}
 };
 const fetcher=async(url,options)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(options.headers.Authorization,'Bearer '+secret);assert.equal(options.headers['Stripe-Version'],'2025-08-27.basil');assert.equal(options.redirect,'manual');
  if(u.pathname==='/v1/invoice_payments'){assert.equal(u.searchParams.get('invoice'),'in_1');assert.equal(u.searchParams.get('status'),'paid');}
  assert.ok(objects[u.pathname],u.pathname);
  return Response.json(objects[u.pathname]);
 };
 return {objects,fetcher,read:()=>readInitialStripePayment({event,secret,fetcher})};
}
test('initial payment is reconstructed from six authenticated provider reads',async()=>{
 const {read}=fixture();const s=await read();
 assert.equal(s.paymentId,'pi_1');assert.equal(s.amountPaidMinor,1500);assert.equal(s.periodEnd,now+2592000);assert.equal(s.initialPayment,true);assert.equal(s.workspaceId,'w1');
});
test('refunded, disputed and uncaptured charges do not activate memberships',async()=>{
 for(const change of [{refunded:true},{amount_refunded:1},{disputed:true},{captured:false},{amount_captured:1499},{customer:'cus_other'}]){
  const {objects,read}=fixture();Object.assign(objects['/v1/charges/ch_1'],change);assert.equal(await read(),null);
 }
});
test('mismatched invoice, subscription, price and payment identity require reconciliation',async()=>{
 for(const [path,change] of [['/v1/invoices/in_1',{billing_reason:'subscription_cycle'}],['/v1/invoices/in_1',{amount_paid:1499}],['/v1/subscriptions/sub_1',{latest_invoice:'in_other'}],['/v1/payment_intents/pi_1',{amount_received:1499}],['/v1/checkout/sessions/cs_test_example',{livemode:true}],['/v1/invoice_payments',{has_more:true}]]){
  const {objects,read}=fixture();Object.assign(objects[path],change);assert.equal(await read(),null);
 }
});
test('invalid webhook signature and disabled sandbox never query provider or database',async()=>{
 const db={prepare(){assert.fail('Unexpected database access');}},fetcher=()=>assert.fail('Unexpected provider access');
 const args={db,rawBody:new TextEncoder().encode(JSON.stringify(event)),signature:'invalid',webhookSecret:'whsec_example',secret,now,fetcher};
 assert.equal((await reconcileInitialStripeEvent({...args,enabled:false})).reason,'sandbox_disabled');
 assert.equal((await reconcileInitialStripeEvent({...args,enabled:true})).reason,'invalid_signature');
});

test('recurring invoice reconstructs a verified renewal, not an initial purchase',async()=>{
 const {objects,fetcher}=fixture();
 objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';
 objects['/v1/subscriptions/sub_1'].metadata={...meta,workspace_id:'11111111-2222-4333-8444-555555555555',checkout_id:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'};
 const s=await readStripeRenewal({event:{...event,type:'invoice.paid',data:{object:{id:'in_1'}}},secret,fetcher});
 assert.equal(s.workspaceId,'11111111-2222-4333-8444-555555555555');assert.equal(s.initialPayment,false);assert.equal(s.paymentId,'pi_1');assert.equal(s.periodStart,now);assert.equal(s.periodEnd,now+2592000);
});
test('initial invoices are ignored and mismatched or refunded renewals require reconciliation',async()=>{
 const e={...event,type:'invoice.paid',data:{object:{id:'in_1'}}};
 const a=fixture();assert.deepEqual(await readStripeRenewal({event:e,secret,fetcher:a.fetcher}),{ignored:true});
 for(const [path,change] of [['/v1/charges/ch_1',{refunded:true}],['/v1/subscriptions/sub_1',{latest_invoice:'in_other'}],['/v1/invoices/in_1',{status:'open'}]]){
  const b=fixture();b.objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';Object.assign(b.objects[path],change);
  assert.equal(await readStripeRenewal({event:e,secret,fetcher:b.fetcher}),null);
 }
});

test('renewals reject malformed local identifiers while admitting UUIDs',async()=>{
 for(const patch of [{workspace_id:'bad/path'},{checkout_id:'bad space'},{checkout_id:''},{checkout_id:'x'.repeat(129)}]){
  const f=fixture();f.objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';f.objects['/v1/subscriptions/sub_1'].metadata={...meta,...patch};
  assert.equal(await readStripeRenewal({event:{...event,type:'invoice.paid',data:{object:{id:'in_1'}}},secret,fetcher:f.fetcher}),null);
 }
});


test('sandbox no-tax path rejects unexpected tax rather than producing a misleading payment snapshot',async()=>{
 for(const [path,patch] of [
  ['/v1/checkout/sessions/cs_test_example',{total_details:{amount_tax:10}}],
  ['/v1/checkout/sessions/cs_test_example',{automatic_tax:{enabled:true}}],
  ['/v1/invoices/in_1',{total_taxes:[{amount:10}]}],
  ['/v1/invoices/in_1',{total_excluding_tax:1490}],
  ['/v1/invoices/in_1',{default_tax_rates:['txr_fixture']}],
  ['/v1/subscriptions/sub_1',{automatic_tax:{enabled:true}}]
 ]){
  const f=fixture();Object.assign(f.objects[path],patch);assert.equal(await f.read(),null);
 }
});
