import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileLiveSessionTerminal,readLiveNotice,reconcileLiveLifecycleEvent} from '../server-preparation/stripe-live-lifecycle.js';
const now=1800000000;
function fixture(){
 const attempt={id:'attempt1',workspace_id:'workspace1',provider_session_id:'cs_live_1',state:'open',amount_minor:2900,created_at:now-100};
 const billing={workspace_id:'workspace1',provider_customer_id:'cus_1',provider_subscription_id:'sub_1',provider_session_id:'cs_live_1',period_end:now,status:'active'};
 const event={id:'evt_lifecycle',type:'checkout.session.expired',created:now,livemode:true,data:{object:{id:'cs_live_1'}}};
 const records={
 'checkout/sessions/cs_live_1':{id:'cs_live_1',object:'checkout.session',livemode:true,mode:'subscription',payment_status:'unpaid',status:'expired',customer:'cus_1',subscription:null,payment_intent:null,currency:'usd',client_reference_id:'attempt1',metadata:{checkout_id:'attempt1',purpose:'subscription'},amount_total:2900,expires_at:now},
 'subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:true,status:'active',customer:'cus_1',latest_invoice:'in_1',metadata:{checkout_id:'attempt1'},cancel_at_period_end:true},
 'invoices/in_1':{id:'in_1',object:'invoice',livemode:true,status:'open',billing_reason:'subscription_cycle',attempted:true,amount_remaining:2900,amount_paid:0,customer:'cus_1',parent:{type:'subscription_details',subscription_details:{subscription:'sub_1'}}}
 };
 const f={attempt,billing,event,records,writes:[],gets:[],now,refund:null};
 f.db={prepare(sql){let args=[];const stmt={bind(...a){args=a;return stmt},async first(){
  if(sql.includes('FROM checkout_attempts'))return f.attempt;
  if(sql.includes('FROM billing_accounts'))return f.billing;
  if(sql.includes('FROM satisfaction_refund_completions'))return f.refund;
  assert.fail(sql);
 },async run(){f.writes.push({sql,args});return {success:true,meta:{changes:1}}}};return stmt}};
 f.get=async(path)=>{f.gets.push(path);assert.ok(records[path],path);return records[path]};
 return f;
}
function notice(f,type,object,previous){f.event={...f.event,type,data:{object,previous_attributes:previous}}}
test('confirmed live unpaid expiry releases only the reserved session, once',async()=>{
 const f=fixture();assert.deepEqual(await reconcileLiveSessionTerminal(f),{applied:true});assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0].args.slice(0,5),['expired',now,'attempt1','workspace1','cs_live_1']);
 f.attempt.state='expired';assert.equal((await reconcileLiveSessionTerminal(f)).reason,'already_applied');assert.equal(f.writes.length,1);
});
test('expired attempts cannot release an uncertain, paid, sandbox, linked, or mismatched session',async()=>{
 for(const mutate of [f=>{f.attempt.state='uncertain'},f=>{f.attempt.provider_session_id='cs_test_1'},f=>{f.records['checkout/sessions/cs_live_1'].payment_status='paid'},f=>{f.records['checkout/sessions/cs_live_1'].subscription='sub_1'},f=>{f.records['checkout/sessions/cs_live_1'].expires_at=now+1},f=>{f.records['checkout/sessions/cs_live_1'].livemode=false}]){
  const f=fixture();mutate(f);assert.equal((await reconcileLiveSessionTerminal(f)).applied,false);assert.equal(f.writes.length,0);
 }
});
test('async failure only releases when cancellation or expiry and zero-paid void invoice are both verified',async()=>{
 const f=fixture();notice(f,'checkout.session.async_payment_failed',{id:'cs_live_1'});Object.assign(f.records['checkout/sessions/cs_live_1'],{status:'complete',subscription:'sub_1',invoice:'in_1'});
 assert.equal((await reconcileLiveSessionTerminal(f)).applied,false);assert.equal(f.writes.length,0);
 f.records['subscriptions/sub_1'].status='incomplete_expired';f.records['invoices/in_1'].status='void';
 assert.deepEqual(await reconcileLiveSessionTerminal(f),{applied:true});assert.equal(f.writes[0].args[0],'failed');
});
test('failure does not extend or shorten an already-paid period; recovered invoices are ignored',async()=>{
 const f=fixture();notice(f,'invoice.payment_failed',{id:'in_1'});f.records['subscriptions/sub_1'].status='past_due';
 const s=await readLiveNotice(f);assert.equal(s.kind,'payment_failed');assert.equal(s.paidPeriodEnd,now);assert.equal(s.workspaceId,'workspace1');assert.equal(f.writes.length,0);
 f.records['invoices/in_1'].status='paid';assert.equal((await readLiveNotice(f)).reason,'superseded_payment_failure');
});
test('cancellation scheduling and reversal are based on live provider state, not arbitrary event metadata',async()=>{
 const f=fixture();notice(f,'customer.subscription.updated',{id:'sub_1',cancel_at_period_end:true,metadata:{workspace_id:'wrong'}},{cancel_at_period_end:false});
 const s=await readLiveNotice(f);assert.equal(s.kind,'cancel_scheduled');assert.equal(s.workspaceId,'workspace1');
 f.records['subscriptions/sub_1'].cancel_at_period_end=false;assert.equal((await readLiveNotice(f)).reason,'superseded_update');
 notice(f,'customer.subscription.updated',{id:'sub_1',cancel_at_period_end:false},{cancel_at_period_end:true});assert.equal((await readLiveNotice(f)).kind,'cancel_reversed');
 notice(f,'customer.subscription.updated',{id:'sub_1',cancel_at_period_end:false});assert.equal((await readLiveNotice(f)).reason,'unrelated_update');
});
test('only actual end of a paid period is cancelled; early terminations and mismatched customer require reconciliation',async()=>{
 const f=fixture();notice(f,'customer.subscription.deleted',{id:'sub_1'});Object.assign(f.records['subscriptions/sub_1'],{status:'canceled',ended_at:now});
 assert.equal((await readLiveNotice(f)).kind,'ended');
 f.billing.period_end=now+1;assert.equal(await readLiveNotice(f),null);
 f.billing.period_end=now;f.billing.provider_customer_id='cus_other';assert.equal(await readLiveNotice(f),null);
});
test('creation never grants access and verified refund cancellation can be acknowledged after unlinking',async()=>{
 const f=fixture();f.billing=null;notice(f,'customer.subscription.created',{id:'sub_1'});assert.equal((await readLiveNotice(f)).reason,'creation_not_payment');
 notice(f,'customer.subscription.deleted',{id:'sub_1'});f.records['subscriptions/sub_1'].status='canceled';assert.equal(await readLiveNotice(f),null);
 f.refund={event_id:'evt_refund'};assert.equal((await readLiveNotice(f)).reason,'refund_cancellation_already_recorded');
});
test('invalid event signature cannot query provider or local database',async()=>{
 const result=await reconcileLiveLifecycleEvent({env:{STRIPE_LIVE_WEBHOOK_SECRET:'whsec_test_fake',DB:{prepare(){assert.fail('db access')}}},request:new Request('https://businesscheckai.com/api/future'),rawBody:new Uint8Array([1]),signature:'bad',now,fetcher:()=>assert.fail('fetch')});
 assert.deepEqual(result,{applied:false,reason:'invalid_signature'});
});

test('legacy terminal reconciliation never releases a tax-marked or tax-enabled Checkout, even at base-only total',async()=>{
 for(const mutate of [
  f=>{f.records['checkout/sessions/cs_live_1'].automatic_tax={enabled:true}},
  f=>{f.records['checkout/sessions/cs_live_1'].metadata.tax_mode='stripe_automatic_exclusive'},
  f=>{f.records['checkout/sessions/cs_live_1'].total_details={amount_tax:114}}
 ]){
  const f=fixture();mutate(f);assert.equal((await reconcileLiveSessionTerminal(f)).applied,false);assert.equal(f.writes.length,0);
 }
 for(const mutate of [
  f=>{f.records['subscriptions/sub_1'].automatic_tax={enabled:true}},
  f=>{f.records['subscriptions/sub_1'].metadata.tax_mode='stripe_automatic_exclusive'},
  f=>{f.records['invoices/in_1'].automatic_tax={enabled:true}},
  f=>{f.records['invoices/in_1'].parent.subscription_details.metadata={tax_mode:'stripe_automatic_exclusive'}}
 ]){
  const f=fixture();notice(f,'checkout.session.async_payment_failed',{id:'cs_live_1'});
  Object.assign(f.records['checkout/sessions/cs_live_1'],{status:'complete',subscription:'sub_1',invoice:'in_1'});
  f.records['subscriptions/sub_1'].status='incomplete_expired';f.records['invoices/in_1'].status='void';
  mutate(f);assert.equal((await reconcileLiveSessionTerminal(f)).applied,false);assert.equal(f.writes.length,0);
 }
});
