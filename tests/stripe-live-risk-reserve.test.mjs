import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readLiveRisk,reconcileLiveRiskEvent,liveLedgerPayment} from '../server-preparation/stripe-live-risk.js';
import {assessLiveReserve,REFUND_RESERVE_SECONDS,inspectLivePaymentSettlement} from '../server-preparation/live-refund-reserve.js';
const now=1800000000,secret='whsec_fictional_live_key';
function fixture(){
 const p={provider_payment_id:'pi_1',workspace_id:'w1',gross_minor:2900,refunded_minor:0,currency:'USD',status:'succeeded',customer_id:'cus_1',subscription_id:'sub_1',provider_session_id:'cs_live_1'};
 const objects={
 'account':{id:'acct_fixture',object:'account'},
 'charges/ch_1':{id:'ch_1',object:'charge',livemode:true,payment_intent:'pi_1',customer:'cus_1',currency:'usd',paid:true,captured:true,amount:2900,amount_captured:2900,amount_refunded:0,refunded:false,disputed:false,balance_transaction:'txn_1'},
 'payment_intents/pi_1':{id:'pi_1',object:'payment_intent',livemode:true,status:'succeeded',latest_charge:'ch_1',customer:'cus_1',amount_received:2900,currency:'usd'},
 'refunds/re_1':{id:'re_1',object:'refund',status:'pending',currency:'usd',amount:2900,charge:'ch_1',payment_intent:'pi_1',created:now-5},
 'disputes/du_1':{id:'du_1',object:'dispute',livemode:true,status:'needs_response',currency:'usd',amount:2900,charge:'ch_1',payment_intent:'pi_1',created:now-5},
 'radar/early_fraud_warnings/issfr_1':{id:'issfr_1',object:'radar.early_fraud_warning',livemode:true,actionable:true,charge:'ch_1',created:now-5},
 'subscriptions/sub_1':{id:'sub_1',object:'subscription',livemode:true,status:'canceled',customer:'cus_1'},
 'balance_transactions/txn_1':{id:'txn_1',object:'balance_transaction',source:'ch_1',currency:'usd',amount:2900,fee:100,net:2800,status:'available',available_on:now-10}
 };
 const f={p,objects,event:{id:'evt_risk',object:'event',type:'refund.created',created:now,livemode:true,data:{object:{id:'re_1'}}},now,writes:[],gets:[],queries:[],prior:false,approval:null,marker:[]};
 f.get=async path=>{f.gets.push(path);assert.ok(objects[path],path);return objects[path]};
 f.db={prepare(sql){f.queries.push(sql);let args=[];const stmt={bind(...v){args=v;return stmt},async all(){if(sql.includes('payment_sandbox_environment'))return {success:true,results:f.marker};assert.match(sql,/UNION ALL/);return {success:true,results:[p]};},async first(){if(sql.includes('FROM billing_events'))return f.prior?{provider_event_id:args[0]}:null;if(sql.includes('FROM refund_reviews'))return f.approval;if(sql.includes('FROM satisfaction_refund_completions'))return null;assert.fail(sql);},async run(){f.writes.push({sql,args});if(sql.includes('INSERT INTO live_payment_risk_observations'))return {success:true,results:[{event_id:args[0],payment_id:args[1],provider_object_id:args[3]}]};if(sql.includes('INSERT INTO live_payment_settlement_observations'))return {success:true,results:[{id:args[0],payment_id:args[1],balance_transaction_id:args[3]}]};assert.fail(sql);}};return stmt}};
 f.env={DB:f.db,LIVE_WEBHOOK_RECONCILIATION_ENABLED:'true',STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',STRIPE_LIVE_WEBHOOK_SECRET:secret};
 f.request=new Request('https://businesscheckai.com/api/future-webhook');
 f.fetcher=async(url,opts)=>{assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(new URL(url).origin,'https://api.stripe.com');return Response.json(await f.get(new URL(url).pathname.slice(4)));};
 f.run=async(overrides={})=>{const rawBody=new TextEncoder().encode(JSON.stringify(f.event)),signature='t='+now+',v1='+createHmac('sha256',secret).update(now+'.').update(rawBody).digest('hex');return reconcileLiveRiskEvent({...f,rawBody,signature,...overrides})};
 return f;
}
function event(f,type,id){f.event={...f.event,type,data:{object:{id,metadata:{workspace_id:'forged'}}}};}
test('verified refund, dispute, charge refund and early fraud warning are observation-only',async()=>{
 for(const [type,id,kind,status] of [['refund.created','re_1','refund','pending'],['charge.dispute.created','du_1','dispute','needs_response'],['radar.early_fraud_warning.created','issfr_1','fraud_warning','actionable'],['charge.refunded','ch_1','charge_refund','observed']]){
  const f=fixture();event(f,type,id);if(type==='charge.refunded')f.objects['charges/ch_1'].amount_refunded=300;
  assert.deepEqual(await f.run(),{applied:true});assert.equal(f.writes.length,1);assert.match(f.writes[0].sql,/INSERT INTO live_payment_risk_observations/);assert.equal(f.writes[0].args[4],kind);assert.equal(f.writes[0].args[5],status);
 }
});
test('correction refund is not satisfaction policy: no account restriction or entitlement change',async()=>{
 const f=fixture();f.objects['refunds/re_1'].status='succeeded';Object.assign(f.objects['charges/ch_1'],{amount_refunded:2900,refunded:true});
 assert.deepEqual(await f.run(),{applied:true});assert.equal(f.writes.length,1);assert.match(f.writes[0].sql,/live_payment_risk_observations/);assert.equal(f.writes[0].args[7],2900);
});
test('approved satisfaction refund waits for verified canceled subscription rather than acknowledging early',async()=>{
 const f=fixture();f.approval={id:'review1',status:'approved',reason_category:'satisfaction',approved_at:now-10};
 f.objects['refunds/re_1'].status='succeeded';Object.assign(f.objects['charges/ch_1'],{amount_refunded:2900,refunded:true});f.objects['subscriptions/sub_1'].status='active';
 assert.equal((await f.run()).reason,'reconciliation_required');assert.equal(f.writes.length,0);
});
test('invalid signature, replay, sandbox mode and mismatched payment do not write or mutate',async()=>{
 const a=fixture();assert.equal((await a.run({signature:'bad'})).reason,'invalid_signature');assert.equal(a.queries.length,0);
 const b=fixture();b.prior=true;assert.equal((await b.run()).reason,'already_applied');assert.equal(b.gets.length,0);
 for(const mutate of [f=>{f.marker=[{id:1}]},f=>{f.event.livemode=false},f=>{f.p.provider_session_id='cs_test_1'},f=>{f.objects['charges/ch_1'].livemode=false},f=>{f.objects['payment_intents/pi_1'].customer='cus_other'},f=>{f.objects['refunds/re_1'].amount=3000}]){
  const f=fixture();mutate(f);assert.equal((await f.run()).applied,false);assert.equal(f.writes.length,0);
 }
});
test('risk observations require verified local payment graph rather than claimed event workspace',async()=>{
 const f=fixture();event(f,'radar.early_fraud_warning.created','issfr_1');const s=await readLiveRisk(f);assert.equal(s.payment.workspace_id,'w1');assert.equal(s.paymentId,'pi_1');assert.equal(s.amount,2900);
 f.p.provider_session_id='cs_test_1';assert.equal(await liveLedgerPayment(f.db,'pi_1'),null);
});
test('settlement observation validates matched live charge, fee, net and provider availability',async()=>{
 const f=fixture();assert.deepEqual(await inspectLivePaymentSettlement({...f,paymentId:'pi_1',id:'settlement1'}),{recorded:true});assert.equal(f.writes.length,1);assert.equal(f.writes[0].args[6],2800);
 for(const patch of [{source:'ch_wrong'},{fee:100,net:2900},{status:'available',available_on:now+1},{livemode:false}]){
  const x=fixture();Object.assign(x.objects['balance_transactions/txn_1'],patch);assert.deepEqual(await inspectLivePaymentSettlement({...x,paymentId:'pi_1',id:'settlement1'}),{recorded:false});assert.equal(x.writes.length,0);
 }
});
test('14-day reserve is gross and never claims settled funds are actually spendable',()=>{
 const paidAt=now-REFUND_RESERVE_SECONDS;
 const base={grossMinor:2900,refundedMinor:0,paidAt,now,hasUnresolvedRefund:false,hasUnresolvedRisk:false,settlement:{status:'available',grossMinor:2900,feeMinor:100,netMinor:2800,availableOn:paidAt+86400,observedAt:now-1}};
 assert.deepEqual(assessLiveReserve(base),{grossPrincipalOutstandingMinor:2900,holdUntil:now,requiredHoldMinor:0,eligibleForReserveReleaseReviewMinor:2800,verifiedSpendableMinor:0});
 for(const changes of [{now:now-1},{hasUnresolvedRefund:true},{hasUnresolvedRisk:true},{settlement:null},{settlement:{...base.settlement,observedAt:now-86401}},{settlement:{...base.settlement,status:'pending'}}]){
  const s=assessLiveReserve({...base,...changes});assert.equal(s.requiredHoldMinor,2900);assert.equal(s.eligibleForReserveReleaseReviewMinor,0);assert.equal(s.verifiedSpendableMinor,0);
 }
 assert.equal(assessLiveReserve({...base,refundedMinor:300}).requiredHoldMinor,2600);assert.equal(assessLiveReserve({...base,refundedMinor:2900}).requiredHoldMinor,0);
 assert.throws(()=>assessLiveReserve({...base,hasUnresolvedRisk:undefined}));
});
