import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {reconcileLivePaidEvent,liveWebhookConfig} from '../server-preparation/stripe-live-payment-reconciliation.js';
const now=1800000000,secret='whsec_fictional_live_key',origin='https://businesscheckai.com';
const list=x=>({has_more:false,data:[x]});
function fixture(){
 const prices={business:{amountMinor:1900,providerPriceId:'price_b'},business_plus:{amountMinor:4900,providerPriceId:'price_pro'}};
 const metadata={checkout_id:'attempt1',purpose:'subscription'};
 const event={id:'evt_initial',object:'event',type:'checkout.session.completed',created:now,livemode:true,data:{object:{id:'cs_live_1'}}};
 const attempt={id:'attempt1',workspace_id:'workspace1',state:'open',plan_key:'business',provider_price_id:'price_b',amount_minor:1900,provider_session_id:'cs_live_1',created_at:now-100};
 const billing={workspace_id:'workspace1',provider_customer_id:'cus_1',provider_subscription_id:'sub_1',plan_key:'business',status:'active',period_end:now,provider_price_id:'price_b',amount_minor:1900,provider_session_id:'cs_live_1'};
 const objects={
 '/v1/account':{id:'acct_fixture',object:'account'},
 '/v1/checkout/sessions/cs_live_1':{id:'cs_live_1',object:'checkout.session',livemode:true,mode:'subscription',status:'complete',payment_status:'paid',currency:'usd',customer:'cus_1',subscription:'sub_1',invoice:'in_1',client_reference_id:'attempt1',metadata,amount_total:1900,amount_subtotal:1900},
 '/v1/subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:true,status:'active',customer:'cus_1',latest_invoice:'in_1',metadata,items:list({id:'si_1',quantity:1,current_period_start:now,current_period_end:now+2592000,price:{id:'price_b',livemode:true,currency:'usd',unit_amount:1900,recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}})},
 '/v1/invoices/in_1':{id:'in_1',object:'invoice',livemode:true,customer:'cus_1',parent:{type:'subscription_details',subscription_details:{subscription:'sub_1'}},billing_reason:'subscription_create',status:'paid',currency:'usd',amount_paid:1900,total:1900,amount_remaining:0,post_payment_credit_notes_amount:0,lines:list({amount:1900,quantity:1,parent:{subscription_item_details:{subscription_item:'si_1',proration:false}},pricing:{price_details:{price:'price_b'}},period:{start:now,end:now+2592000}})},
 '/v1/invoice_payments':list({object:'invoice_payment',livemode:true,invoice:'in_1',status:'paid',currency:'usd',amount_paid:1900,payment:{type:'payment_intent',payment_intent:'pi_1'},status_transitions:{paid_at:now}}),
 '/v1/payment_intents/pi_1':{id:'pi_1',object:'payment_intent',livemode:true,status:'succeeded',customer:'cus_1',currency:'usd',amount_received:1900,latest_charge:'ch_1'},
 '/v1/charges/ch_1':{id:'ch_1',object:'charge',livemode:true,payment_intent:'pi_1',customer:'cus_1',currency:'usd',amount:1900,amount_captured:1900,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,payment_method_details:{type:'card'}}
 };
 const f={event,attempt,billing,objects,marker:[],queries:[],gets:[],writes:[],replay:false,failWrite:false};
 const DB={prepare(sql){
  f.queries.push(sql);let args=[];
  const statement={bind(...a){args=a;return statement},async all(){assert.match(sql,/payment_sandbox_environment/);return {success:true,results:f.marker}},async first(){
   if(sql.includes('FROM billing_events'))return f.replay?{provider_event_id:args[0]}:null;
   if(sql.includes('FROM checkout_attempts'))return f.attempt;
   if(sql.includes('FROM initial_subscription_activations a'))return null;
   if(sql.includes('FROM subscription_renewals'))return null;
   if(sql.includes('FROM billing_accounts'))return f.billing;
   assert.fail('Unknown query '+sql);
  },async run(){
   f.writes.push({sql,args});if(f.failWrite)throw Error('simulated DB failure');
   if(sql.includes('INSERT INTO initial_subscription_activations'))return {success:true,results:[{attempt_id:args[0],event_id:args[1],payment_id:args[2]}]};
   if(sql.includes('INSERT INTO subscription_renewals'))return {success:true,results:[{event_id:args[0],payment_id:args[1]}]};
   assert.fail('unexpected DB mutation');
  }};
  return statement;
 }};
 f.env={DB,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',STRIPE_LIVE_WEBHOOK_SECRET:secret,LIVE_SUBSCRIPTION_POLICY:JSON.stringify({currency:'USD',interval:'month',prices})};
 f.fetcher=async(url,opts)=>{
  const u=new URL(url);f.gets.push(u.pathname);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,'Bearer rk_live_fictional_fixture_only');
  if(u.pathname==='/v1/invoice_payments'){assert.equal(u.searchParams.get('invoice'),'in_1');assert.equal(u.searchParams.get('status'),'paid')}
  assert.ok(objects[u.pathname],u.pathname);return Response.json(objects[u.pathname]);
 };
 f.request=new Request(origin+'/api/future-stripe-webhook');
 f.run=async(overrides={})=>{const rawBody=new TextEncoder().encode(JSON.stringify(f.event)),signature='t='+now+',v1='+createHmac('sha256',secret).update(now+'.').update(rawBody).digest('hex');return reconcileLivePaidEvent({env:f.env,request:f.request,rawBody,signature,now,fetcher:f.fetcher,...overrides})};
 return f;
}
test('verified live paid Checkout grants only its reserved workspace after provider reads',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{applied:true});assert.equal(f.gets.length,7);assert.equal(f.writes.length,1);assert.equal(f.writes[0].args[0],'attempt1');assert.equal(f.writes[0].args[2],'pi_1');
});
test('delayed completed unpaid event never grants access; later verified success does',async()=>{
 const f=fixture();f.objects['/v1/checkout/sessions/cs_live_1'].payment_status='unpaid';
 assert.deepEqual(await f.run(),{applied:false,reason:'awaiting_payment'});assert.equal(f.writes.length,0);
 f.event.type='checkout.session.async_payment_succeeded';f.event.id='evt_async';f.objects['/v1/checkout/sessions/cs_live_1'].payment_status='paid';f.objects['/v1/charges/ch_1'].payment_method_details.type='us_bank_account';
 assert.deepEqual(await f.run(),{applied:true});assert.equal(f.writes.length,1);
});
test('forged signature, test event, disabled reconciliation, wrong origin or staging database cannot call Stripe',async()=>{
 const a=fixture();assert.equal((await a.run({signature:'bad'})).reason,'invalid_signature');assert.equal(a.queries.length,0);
 for(const mutate of [f=>{f.event.livemode=false},f=>{f.env.LIVE_WEBHOOK_RECONCILIATION_ENABLED='false'},f=>{f.marker=[{id:1}]},f=>{f.request=new Request('https://businesscheck-staging.pages.dev/api/webhook')},f=>{f.env.STRIPE_LIVE_RESTRICTED_KEY='sk_test_x'}]){
  const f=fixture();mutate(f);assert.equal((await f.run()).applied,false);assert.equal(f.gets.length,0);assert.equal(f.writes.length,0);
 }
});
test('wrong account, reservation, price, refund, dispute, failed or mismatched payment cannot grant access',async()=>{
 for(const mutate of [
  f=>{f.objects['/v1/account'].id='acct_other'},f=>{f.attempt.provider_session_id='cs_test_1'},f=>{f.attempt.plan_key='professional'},f=>{f.attempt.amount_minor=3900},
  f=>{f.objects['/v1/checkout/sessions/cs_live_1'].metadata={checkout_id:'other',purpose:'subscription'}},
  f=>{f.objects['/v1/charges/ch_1'].refunded=true},f=>{f.objects['/v1/charges/ch_1'].disputed=true},f=>{f.objects['/v1/payment_intents/pi_1'].status='processing'},
  f=>{f.objects['/v1/invoice_payments'].data[0].livemode=false},f=>{f.objects['/v1/invoices/in_1'].amount_paid=1}
 ]){const f=fixture();mutate(f);assert.equal((await f.run()).applied,false);assert.equal(f.writes.length,0);}
});
test('renewal uses the durable linked subscription, not event metadata; payment is verified before extending access',async()=>{
 const f=fixture();f.event.id='evt_renewal';f.event.type='invoice.paid';f.event.data.object={id:'in_1',metadata:{workspace_id:'forged'}};
 f.objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';
 assert.deepEqual(await f.run(),{applied:true});assert.equal(f.writes.length,1);assert.match(f.writes[0].sql,/INSERT INTO subscription_renewals/);assert.equal(f.writes[0].args[2],'workspace1');
});
test('renewals reject cross-account or non-live membership and ignore initial invoice notifications',async()=>{
 const a=fixture();a.event.type='invoice.paid';a.event.data.object={id:'in_1'};assert.equal((await a.run()).reason,'initial_invoice_ignored');
 for(const mutate of [f=>{f.billing.provider_session_id='cs_test_1'},f=>{f.billing.provider_customer_id='cus_other'},f=>{f.billing.provider_price_id='price_other'},f=>{f.objects['/v1/charges/ch_1'].amount_refunded=1}]){
  const f=fixture();f.event.type='invoice.paid';f.event.data.object={id:'in_1'};f.objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';mutate(f);assert.equal((await f.run()).applied,false);assert.equal(f.writes.length,0);
 }
});
test('replayed billing event does not fetch or write; failed DB write does not acknowledge payment',async()=>{
 const a=fixture();a.replay=true;assert.equal((await a.run()).reason,'already_applied');assert.equal(a.gets.length,0);assert.equal(a.writes.length,0);
 const b=fixture();b.failWrite=true;assert.equal((await b.run()).reason,'reconciliation_required');
});
test('reconciliation stays configured when admission and new checkout are disabled',async()=>{
 const f=fixture();assert.ok(await liveWebhookConfig(f.request,f.env));assert.equal(f.env.LIVE_CHECKOUT_ENABLED,undefined);assert.equal(f.env.PUBLIC_REGISTRATION_ENABLED,undefined);
});


test('unexpected tax on live checkout or invoice cannot activate or renew, even if gross equals catalog price',async()=>{
 const cases=[
  ['/v1/checkout/sessions/cs_live_1',{automatic_tax:{enabled:true}}],
  ['/v1/checkout/sessions/cs_live_1',{total_details:{amount_tax:164}}],
  ['/v1/checkout/sessions/cs_live_1',{amount_total:2014,total_details:{amount_tax:114}}],
  ['/v1/invoices/in_1',{automatic_tax:{enabled:true}}],
  ['/v1/invoices/in_1',{total_taxes:[{amount:164}]}],
  ['/v1/invoices/in_1',{total_excluding_tax:1736}],
  ['/v1/invoices/in_1',{amount_paid:2014,total:2014,total_taxes:[{amount:114}]}],
  ['/v1/subscriptions/sub_1',{automatic_tax:{enabled:true}}],
  ['/v1/subscriptions/sub_1',{default_tax_rates:['txr_fixture']}],
 ];
 for(const [path,patch] of cases){
  const f=fixture();Object.assign(f.objects[path],patch);
  assert.deepEqual(await f.run(),{applied:false,reason:'reconciliation_required'},path);
  assert.equal(f.writes.length,0);
  if(!path.includes('/checkout/sessions/')){
   const g=fixture();Object.assign(g.objects[path],patch);
   g.event.id='evt_renewal_tax';g.event.type='invoice.paid';g.event.data.object={id:'in_1'};
   g.objects['/v1/invoices/in_1'].billing_reason='subscription_cycle';
   assert.deepEqual(await g.run(),{applied:false,reason:'reconciliation_required'},path);
   assert.equal(g.writes.length,0);
  }
 }
 const f=fixture();
 Object.assign(f.objects['/v1/checkout/sessions/cs_live_1'],{automatic_tax:{enabled:false},total_details:{amount_tax:0}});
 Object.assign(f.objects['/v1/invoices/in_1'],{automatic_tax:{enabled:false},total_taxes:[],default_tax_rates:[],total_excluding_tax:1900});
 Object.assign(f.objects['/v1/subscriptions/sub_1'],{automatic_tax:{enabled:false},default_tax_rates:[]});
 assert.deepEqual(await f.run(),{applied:true});assert.equal(f.writes.length,1);
});

test('previously activated subscriptions renew using their durable original amount and Price, not the new launch catalog',async()=>{
 const f=fixture();f.event.id='evt_historical';f.event.type='invoice.paid';f.event.data.object={id:'in_1'};
 const oldPrice='price_historical',amount=2900;
 Object.assign(f.billing,{provider_price_id:oldPrice,amount_minor:amount});
 Object.assign(f.objects['/v1/subscriptions/sub_1'].items.data[0].price,{id:oldPrice,unit_amount:amount});
 const inv=f.objects['/v1/invoices/in_1'];
 Object.assign(inv,{billing_reason:'subscription_cycle',amount_paid:amount,total:amount});
 inv.lines.data[0].amount=amount;inv.lines.data[0].pricing.price_details.price=oldPrice;
 f.objects['/v1/invoice_payments'].data[0].amount_paid=amount;
 f.objects['/v1/payment_intents/pi_1'].amount_received=amount;
 Object.assign(f.objects['/v1/charges/ch_1'],{amount,amount_captured:amount});
 assert.deepEqual(await f.run(),{applied:true});
 assert.equal(f.writes[0].args[6],oldPrice);assert.equal(f.writes[0].args[7],amount);
});
