import test from 'node:test';
import assert from 'node:assert/strict';
import {createStripeBillingPortal} from '../server-preparation/stripe-billing-portal.js';
import {createStripeTipCheckout,readStripeTipPayment} from '../server-preparation/stripe-tips.js';
const now=1800000000,secret='sk_test_example',origin='https://businesscheck-staging.pages.dev',returnUrl=origin+'/payment-sandbox.html';
const baseConfig={id:'bpc_test',object:'billing_portal.configuration',livemode:false,active:true,features:{subscription_update:{enabled:false},subscription_cancel:{enabled:true,mode:'at_period_end',proration_behavior:'none'},invoice_history:{enabled:true},payment_method_update:{enabled:true}}};
function portalFixture({billing={provider_customer_id:'cus_test'},config=baseConfig,sessionPatch={}}={}){
 const calls=[];
 const db={prepare(sql){assert.match(sql,/m.role='owner'/);assert.match(sql,/kind='permanent'/);return {bind(...args){assert.deepEqual(args,['w1','a',now]);return {first:async()=>billing};}};}};
 const fetcher=async(url,options)=>{
  calls.push(url);assert.equal(options.headers.Authorization,'Bearer '+secret);assert.equal(options.redirect,'manual');
  if(url.endsWith('/configurations/bpc_test'))return Response.json(config);
  assert.ok(url.endsWith('/billing_portal/sessions'));const p=new URLSearchParams(options.body);
  assert.equal(p.get('customer'),'cus_test');assert.equal(p.get('configuration'),'bpc_test');assert.equal(p.get('return_url'),returnUrl);
  return Response.json({id:'bps_test',object:'billing_portal.session',livemode:false,customer:'cus_test',configuration:'bpc_test',return_url:returnUrl,url:'https://billing.stripe.com/p/session/test',...sessionPatch});
 };
 return {calls,create:()=>createStripeBillingPortal({db,account:'a',workspace:'w1',now,secret,configurationId:'bpc_test',enabled:true,origin,fetcher})};
}
test('billing portal opens for verified owner and approved configuration',async()=>{
 const {create,calls}=portalFixture();assert.deepEqual(await create(),{allowed:true,url:'https://billing.stripe.com/p/session/test'});assert.equal(calls.length,2);
 const denied=portalFixture({billing:null});assert.deepEqual(await denied.create(),{allowed:false});assert.equal(denied.calls.length,0);
});
test('billing portal accepts the observed query-token route without altering it',async()=>{
 const url='https://billing.stripe.com/p/session?secret=test_opaque-token_123';
 assert.deepEqual(await portalFixture({sessionPatch:{url}}).create(),{allowed:true,url});
});
test('billing portal rejects plan changes, immediate cancellation and unsafe destination',async()=>{
 for(const features of [{subscription_update:{enabled:true}},{subscription_cancel:{enabled:true,mode:'immediately',proration_behavior:'none'}},{subscription_cancel:{enabled:true,mode:'at_period_end',proration_behavior:'create_prorations'}}]){
  const f=portalFixture({config:{...baseConfig,features:{...baseConfig.features,...features}}});await assert.rejects(f.create,/Unsafe billing portal/);assert.equal(f.calls.length,1);
 }
 for(const sessionPatch of [{customer:'cus_other'},{return_url:'https://example.test'},{url:'https://billing.stripe.com.example.test/p/session/test'},{url:'http://billing.stripe.com/p/session?secret=token'},{url:'https://user:pass@billing.stripe.com/p/session?secret=token'},{url:'https://billing.stripe.com/p/session'},{url:'https://billing.stripe.com/p/session?secret='},{url:'https://billing.stripe.com/p/session?secret=token&secret=other'},{url:'https://billing.stripe.com/p/session?secret=token&next=elsewhere'},{url:'https://billing.stripe.com/p/session?secret=token#extra'},{url:'https://billing.stripe.com/p/session?secret=%2Ftoken'},{url:'https://billing.stripe.com/p/session/test/extra'},{url:'https://billing.stripe.com/p/session/test?secret=other'},{livemode:true}]){
  await assert.rejects(portalFixture({sessionPatch}).create);
 }
});
const meta={purpose:'tip',tip_id:'tip1',workspace_id:'w1'};
const reservation={allowed:true,attemptId:'tip1',amountMinor:500,idempotencyKey:'businesscheck/tip/tip1'};
const tipSession={id:'cs_test_tip',object:'checkout.session',livemode:false,status:'open',mode:'payment',client_reference_id:'tip1',metadata:meta,currency:'usd',amount_total:500,url:'https://checkout.stripe.com/c/pay/cs_test_tip'};
test('tip checkout is one-time, exact amount, and returns only to staging',async()=>{
 let calls=0;
 const fetcher=async(url,options)=>{calls++;assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');assert.equal(options.headers['Idempotency-Key'],reservation.idempotencyKey);
  const p=new URLSearchParams(options.body);assert.equal(p.get('mode'),'payment');assert.equal(p.get('line_items[0][price_data][unit_amount]'),'500');assert.equal(p.get('success_url'),returnUrl);assert.equal(p.get('payment_intent_data[metadata][purpose]'),'tip');assert.equal(p.has('subscription_data'),false);
  return Response.json(tipSession);
 };
 const args={reservation,workspace:'w1',secret,enabled:true,origin,fetcher};
 assert.equal((await createStripeTipCheckout(args)).sessionId,'cs_test_tip');
 for(const patch of [{enabled:false},{secret:'sk_live_example'},{reservation:{...reservation,amountMinor:0}},{origin:'https://businesscheck.pages.dev'}])await assert.rejects(()=>createStripeTipCheckout({...args,...patch}));
 assert.equal(calls,1);
});
test('tip checkout accepts Stripe modern hosted route and preserves its fragment',async()=>{
 const url='https://checkout.stripe.com/g/pay/cs_test_tip#test_fragment';
 const r=await createStripeTipCheckout({reservation,workspace:'w1',secret,enabled:true,origin,fetcher:async()=>Response.json({...tipSession,url})});
 assert.equal(r.url,url);assert.equal(r.sessionId,tipSession.id);
});
test('tip checkout rejects wrong amount, subscription mode or untrusted redirect',async()=>{
 for(const patch of [{amount_total:501},{mode:'subscription'},{url:'https://example.test'},{url:'https://checkout.stripe.com/g/pay/cs_test_other'},{url:'https://checkout.stripe.com/c/pay/cs_test_tip_suffix'},{metadata:{...meta,workspace_id:'w2'}},{livemode:true}]){
  await assert.rejects(()=>createStripeTipCheckout({reservation,workspace:'w1',secret,enabled:true,origin,fetcher:async()=>Response.json({...tipSession,...patch})}));
 }
});
function tipFixture(){
 const objects={
 '/v1/checkout/sessions/cs_test_tip':{...tipSession,status:'complete',payment_status:'paid',amount_subtotal:500,subscription:null,payment_intent:'pi_tip'},
 '/v1/payment_intents/pi_tip':{id:'pi_tip',object:'payment_intent',livemode:false,status:'succeeded',currency:'usd',amount_received:500,metadata:meta,latest_charge:'ch_tip'},
 '/v1/charges/ch_tip':{id:'ch_tip',object:'charge',livemode:false,payment_intent:'pi_tip',currency:'usd',amount:500,amount_captured:500,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'},created:now-1}
 };
 const event={id:'evt_tip',livemode:false,type:'checkout.session.completed',created:now,data:{object:{id:'cs_test_tip'}}};
 const fetcher=async(url,options)=>{assert.equal(options.headers.Authorization,'Bearer '+secret);assert.ok(objects[new URL(url).pathname]);return Response.json(objects[new URL(url).pathname]);};
 return {objects,read:()=>readStripeTipPayment({event,secret,fetcher})};
}
test('tip payment reconstruction yields separate one-time payment snapshot',async()=>{
 const s=await tipFixture().read();assert.equal(s.purpose,'tip');assert.equal(s.mode,'payment');assert.equal(s.amountMinor,500);assert.equal(s.paymentId,'pi_tip');assert.equal(s.paidAt,now-1);
});
test('tip reconciliation refuses unsettled, refunded, disputed and mismatched payments',async()=>{
 for(const [path,patch] of [['/v1/checkout/sessions/cs_test_tip',{payment_status:'unpaid'}],['/v1/payment_intents/pi_tip',{amount_received:499}],['/v1/payment_intents/pi_tip',{metadata:{...meta,workspace_id:'other'}}],['/v1/charges/ch_tip',{amount_refunded:1}],['/v1/charges/ch_tip',{disputed:true}],['/v1/charges/ch_tip',{captured:false}],['/v1/charges/ch_tip',{created:now+1}]]){
  const f=tipFixture();Object.assign(f.objects[path],patch);assert.equal(await f.read(),null);
 }
});
