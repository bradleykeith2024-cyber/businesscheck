import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareLiveSubscriptionCheckout,verifiedLiveCheckoutUrl} from '../server-preparation/stripe-live-checkout.js';
const origin='https://businesscheckai.com';
function fixture(){
 const prices={business:{amountMinor:2900,providerPriceId:'price_business_fixture'},business_plus:{amountMinor:5900,providerPriceId:'price_pro_fixture'}};
 const policy={currency:'USD',interval:'month',prices};
 const account={object:'account',id:'acct_fixture',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'}};
 const env={PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture',OIDC_CLIENT_SECRET:'fixture',REGISTRATION_RATE_SECRET:'fictional-value-at-least-thirty-two-characters',LIVE_BILLING_PREFLIGHT_ENABLED:'true',STRIPE_LIVE_ACCOUNT_ID:account.id,STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',LIVE_SUBSCRIPTION_POLICY:JSON.stringify(policy),LIVE_CHECKOUT_ENABLED:'true',LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',LIVE_REFUND_RESERVE_VERIFIED:'true',LIVE_TAX_MODE:'reviewed_no_collection',DB:{prepare(){return {all:async()=>({success:true,results:[]})};}}};
 const reservation={allowed:true,attemptId:'attempt-fixture',idempotencyKey:'businesscheck/checkout/attempt-fixture',price:{plan:'business',...prices.business,currency:'USD',interval:'month'},providerCustomerId:'cus_fixture'};
 const f={env,reservation,request:new Request(origin+'/api/future-checkout'),workspace:'workspace-fixture',calls:[],account,override:{},postOverride:{},postStatus:200};
 f.fetcher=async(url,opts)=>{
  f.calls.push({url,opts});assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,'Bearer rk_live_fictional_fixture_only');
  if(opts.method==='POST'){
   assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
   if(f.postStatus!==200)return new Response('private Stripe error',{status:f.postStatus});
   return Response.json({object:'checkout.session',id:'cs_live_fixture',livemode:true,status:'open',mode:'subscription',client_reference_id:'attempt-fixture',metadata:{checkout_id:'attempt-fixture',purpose:'subscription'},amount_subtotal:reservation.price.amountMinor,amount_total:reservation.price.amountMinor,currency:'usd',customer:'cus_fixture',url:'https://checkout.stripe.com/c/pay/cs_live_fixture#test',...f.postOverride});
  }
  assert.equal(opts.method,'GET');
  if(url.endsWith('/account'))return Response.json(f.account);
  const p=Object.values(prices).find(p=>url.endsWith('/prices/'+p.providerPriceId));assert.ok(p);
  return Response.json({object:'price',id:p.providerPriceId,livemode:true,active:true,currency:'usd',unit_amount:p.amountMinor,type:'recurring',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit',...f.override});
 };
 return f;
}
test('both live plans use provider-approved price, durable attempt and hosted checkout only',async()=>{
 for(const plan of ['business','business_plus']){
  const f=fixture();if(plan==='business_plus')f.reservation.price={plan,amountMinor:5900,providerPriceId:'price_pro_fixture',currency:'USD',interval:'month'};
  const execute=await prepareLiveSubscriptionCheckout(f);assert.equal(f.calls.length,3);assert.ok(f.calls.every(c=>c.opts.method==='GET'));
  assert.equal((await execute()).sessionId,'cs_live_fixture');assert.equal(f.calls.length,4);
  const {opts}=f.calls[3],body=new URLSearchParams(opts.body);
  assert.equal(opts.headers['Idempotency-Key'],f.reservation.idempotencyKey);
  assert.equal(body.get('line_items[0][price]'),f.reservation.price.providerPriceId);assert.equal(body.get('line_items[0][quantity]'),'1');
  assert.equal(body.get('mode'),'subscription');assert.equal(body.get('customer'),'cus_fixture');
  assert.equal(body.get('success_url'),origin+'/account.html');assert.equal(body.get('cancel_url'),origin+'/account.html');
  assert.equal(body.get('metadata[checkout_id]'),'attempt-fixture');assert.equal(body.get('subscription_data[metadata][checkout_id]'),'attempt-fixture');
  assert.ok(![...body.keys()].some(k=>k.startsWith('payment_method_types')));
  assert.equal(body.get('automatic_tax[enabled]'),'false');
  await assert.rejects(execute,/already attempted/);assert.equal(f.calls.length,4);
 }
});
test('disabled release gates, invalid origin, legacy plan, unapproved price or sandbox credentials issue no POST',async()=>{
 for(const change of [
  f=>{delete f.env.LIVE_CHECKOUT_ENABLED},f=>{delete f.env.LIVE_WEBHOOK_RECONCILIATION_ENABLED},f=>{delete f.env.LIVE_REFUND_RESERVE_VERIFIED},f=>{delete f.env.LIVE_TAX_MODE},
  f=>{f.request=new Request('https://businesscheck-staging.pages.dev/api/future-checkout')},
  f=>{f.reservation.price.plan='professional'},f=>{f.reservation.price.amountMinor=3900},f=>{f.reservation.price.providerPriceId='price_forged'},
  f=>{f.env.STRIPE_LIVE_RESTRICTED_KEY='sk_test_fixture'},f=>{f.reservation.idempotencyKey='incorrect'},f=>{f.reservation.allowed=false},
  f=>{f.env.DB={prepare:()=>({all:async()=>({success:true,results:[{id:1}]})})}},f=>{f.account.charges_enabled=false},f=>{f.override={livemode:false}}
 ]){
  const f=fixture();change(f);await assert.rejects(()=>prepareLiveSubscriptionCheckout(f));assert.ok(f.calls.every(c=>c.opts.method==='GET'));
 }
});
test('ambiguous results and test mode cannot return a checkout or be blindly retried',async()=>{
 for(const change of [f=>{f.postStatus=503},f=>{f.postOverride={livemode:false}},f=>{f.postOverride={amount_total:3900}},f=>{f.postOverride={customer:'cus_different'}},f=>{f.postOverride={url:'https://evil.example/c/pay/cs_live_fixture'}},f=>{f.postOverride={id:'cs_test_fixture'}}]){
  const f=fixture();change(f);const execute=await prepareLiveSubscriptionCheckout(f);await assert.rejects(execute);await assert.rejects(execute,/already attempted/);assert.equal(f.calls.filter(c=>c.opts.method==='POST').length,1);
 }
});
test('hosted URL must match the exact live session and Stripe host',()=>{
 assert.equal(verifiedLiveCheckoutUrl('https://checkout.stripe.com/g/pay/cs_live_fixture','cs_live_fixture'),'https://checkout.stripe.com/g/pay/cs_live_fixture');
 for(const url of ['https://checkout.stripe.com.evil.example/c/pay/cs_live_fixture','https://checkout.stripe.com/c/pay/cs_live_other','https://checkout.stripe.com/c/pay/cs_test_fixture','https://user@checkout.stripe.com/c/pay/cs_live_fixture'])assert.throws(()=>verifiedLiveCheckoutUrl(url,'cs_live_fixture'));
});


test('unreviewed tax modes cannot contact provider and unexpected tax cannot return a checkout URL',async()=>{
 for(const mode of ['automatic_tax','reviewed_tax_collection','inclusive_tax']){
  const f=fixture();f.env.LIVE_TAX_MODE=mode;
  await assert.rejects(()=>prepareLiveSubscriptionCheckout(f));assert.equal(f.calls.length,0);
 }
 for(const plan of ['business','business_plus']){
  for(const patch of [
   {automatic_tax:{enabled:true}},
   {total_details:{amount_tax:1}},
   {total_details:{amount_tax:'0'}},
   {total_details:{}},
   {automatic_tax:{enabled:'false'}},
   {amount_total:plan==='business'?3074:6254}
  ]){
   const f=fixture();
   if(plan==='business_plus')f.reservation.price={plan,amountMinor:5900,providerPriceId:'price_pro_fixture',currency:'USD',interval:'month'};
   f.postOverride=patch;
   const execute=await prepareLiveSubscriptionCheckout(f);
   await assert.rejects(execute,/reconciliation/);
   await assert.rejects(execute,/already attempted/);
   assert.equal(f.calls.filter(c=>c.opts.method==='POST').length,1);
  }
 }
 const f=fixture();
 f.postOverride={automatic_tax:{enabled:false},total_details:{amount_tax:0}};
 assert.equal((await (await prepareLiveSubscriptionCheckout(f))()).sessionId,'cs_live_fixture');
});
