// Run only with an already migrated disposable local D1 binding. All accounts,
// sessions, Stripe identifiers and verified-provider snapshots are fictional.
// This exercises transaction confirmation, not provider signature or network I/O.
import assert from 'node:assert/strict';
import {sessionHash} from '../server-preparation/sessions.js';
import {applyInitialSubscription} from '../server-preparation/subscription-activation.js';
import {applyRenewal} from '../server-preparation/subscription-renewal.js';
import {applySubscriptionNotice} from '../server-preparation/subscription-notices.js';
import {completeSatisfactionRefund} from '../server-preparation/satisfaction-refunds.js';
import {completeTip} from '../server-preparation/voluntary-tips.js';
import {onRequestPost as refundPost} from '../functions/api/refund-sandbox.js';
import {createFraudReview,decideFraudReview} from '../server-preparation/fraud-review.js';

export async function exerciseBillingConfirmation(DB){
 const now=Math.floor(Date.now()/1000),day=86400;
 const buyer='billing-fixture-buyer',admin='billing-fixture-admin',renewalWorkspace='billing-fixture-renewal',refundWorkspace='billing-fixture-refund';
 const origin='https://businesscheck-staging.pages.dev';
 const policy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'price_fictional'}}};
 const buyerToken='1'.repeat(64),adminToken='2'.repeat(64);
 const run=(sql,...args)=>DB.prepare(sql).bind(...args).run(),first=(sql,...args)=>DB.prepare(sql).bind(...args).first();
 const count=async(table,where,...args)=>(await first('SELECT COUNT(*) AS n FROM '+table+' WHERE '+where,...args)).n;
 for(const [id,email,token] of [[buyer,'billing-buyer@example.test',buyerToken],[admin,'billing-admin@example.test',adminToken]]){
  await run('INSERT INTO accounts(id,email) VALUES(?,?)',id,email);
  await run('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)',await sessionHash(token),id,now-60,now+3600);
 }
 for(const workspace of [renewalWorkspace,refundWorkspace]){
  await run('INSERT INTO workspaces(id,name) VALUES(?,?)',workspace,'Fictional billing fixture');
  await run("INSERT INTO memberships(workspace_id,account_id,role) VALUES(?,?,'owner')",workspace,buyer);
 }
 async function activate(workspace,suffix,paidAt,periodEnd){
  const snapshot={checkoutId:'attempt_'+suffix,sessionId:'cs_test_'+suffix,workspaceId:workspace,eventId:'evt_init_'+suffix,customerId:'cus_'+suffix,subscriptionId:'sub_'+suffix,paymentId:'pi_init_'+suffix,mode:'subscription',status:'active',paymentStatus:'paid',initialPayment:true,priceId:'price_fictional',quantity:1,currency:'USD',interval:'month',amountPaidMinor:1500,paidAt,periodEnd};
  await run("INSERT INTO checkout_attempts(id,workspace_id,account_id,plan_key,provider_price_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,?,'professional','price_fictional',1500,'open',?,?,?)",snapshot.checkoutId,workspace,buyer,snapshot.sessionId,paidAt-60,paidAt-60);
  assert.deepEqual(await applyInitialSubscription(DB,{snapshot,policy,now}),{applied:true});
  assert.deepEqual(await applyInitialSubscription(DB,{snapshot,policy,now}),{applied:false,reason:'already_applied'});
  assert.equal((await first('SELECT state FROM checkout_attempts WHERE id=?',snapshot.checkoutId)).state,'completed');
  assert.equal(await count('payment_ledger','provider_payment_id=?',snapshot.paymentId),1);
  return snapshot;
 }
 const initial=await activate(renewalWorkspace,'billing_renewal',now-29*day,now+90);
 const notice={eventId:'evt_billing_notice',workspaceId:renewalWorkspace,customerId:initial.customerId,subscriptionId:initial.subscriptionId,kind:'payment_failed',status:'past_due',paymentStatus:'failed',observedAt:now,paidPeriodEnd:initial.periodEnd};
 assert.deepEqual(await applySubscriptionNotice(DB,{snapshot:notice,now}),{applied:true});
 assert.deepEqual(await applySubscriptionNotice(DB,{snapshot:notice,now}),{applied:false,reason:'already_applied'});
 assert.equal((await first('SELECT period_end FROM billing_accounts WHERE workspace_id=?',renewalWorkspace)).period_end,initial.periodEnd);
 const renewal={...initial,eventId:'evt_billing_renewal',paymentId:'pi_billing_renewal',initialPayment:false,paidAt:now,periodStart:initial.periodEnd,periodEnd:initial.periodEnd+30*day};
 assert.deepEqual(await applyRenewal(DB,{snapshot:renewal,now}),{applied:true});
 assert.deepEqual(await applyRenewal(DB,{snapshot:renewal,now}),{applied:false,reason:'already_applied'});
 assert.equal((await first('SELECT period_end FROM billing_accounts WHERE workspace_id=?',renewalWorkspace)).period_end,renewal.periodEnd);
 assert.equal(await count('payment_ledger','provider_payment_id=?',renewal.paymentId),1);
 const billingBefore=await first('SELECT * FROM billing_accounts WHERE workspace_id=?',renewalWorkspace);
 const tip={attemptId:'tip_billing_fixture',sessionId:'cs_test_billing_tip',workspaceId:renewalWorkspace,eventId:'evt_billing_tip',paymentId:'pi_billing_tip',purpose:'tip',mode:'payment',paymentStatus:'paid',currency:'USD',amountMinor:500,paidAt:now};
 await run("INSERT INTO tip_attempts(id,workspace_id,account_id,amount_minor,state,provider_session_id,created_at,updated_at) VALUES(?,?,?,500,'open',?,?,?)",tip.attemptId,renewalWorkspace,buyer,tip.sessionId,now-60,now-60);
 assert.deepEqual(await completeTip(DB,{snapshot:tip,now}),{applied:true});
 assert.deepEqual(await completeTip(DB,{snapshot:tip,now}),{applied:false,reason:'already_applied'});
 assert.deepEqual(await first('SELECT * FROM billing_accounts WHERE workspace_id=?',renewalWorkspace),billingBefore);
 assert.equal((await first('SELECT purpose FROM payment_ledger WHERE provider_payment_id=?',tip.paymentId)).purpose,'tip');

 const purchase=await activate(refundWorkspace,'billing_refund',now-120,now+29*day);
 // Canonical sandbox marker is inserted only in this local disposable database.
 await run("INSERT INTO payment_sandbox_environment(id,origin,purpose) VALUES(1,?,'isolated_test_only')",origin);
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',PAYMENT_SANDBOX_ENABLED:'true',PAYMENT_SANDBOX_ORIGIN:origin,STRIPE_TEST_SECRET:'sk_test_fictional',PAYMENT_SANDBOX_ADMIN_ENABLED:'true',PAYMENT_SANDBOX_ADMIN_ACCOUNTS:JSON.stringify([admin])};
 const refund=(token,body)=>refundPost({request:new Request(origin+'/api/refund-sandbox',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'__Host-bc_session='+token},body:JSON.stringify(body)}),env});
 const request=await refund(buyerToken,{action:'request',workspace:refundWorkspace,purchaseId:purchase.checkoutId,category:'satisfaction'});
 assert.equal(request.status,201);const pending=await request.json();assert.equal(pending.refundSent,false);
 assert.equal((await first('SELECT status FROM refund_reviews WHERE id=?',pending.reviewId)).status,'pending');
 const approval=await refund(adminToken,{action:'approve',reviewId:pending.reviewId});
 assert.equal(approval.status,200);assert.equal((await approval.json()).refundSent,false);
 assert.equal((await first('SELECT status FROM refund_reviews WHERE id=?',pending.reviewId)).status,'approved');
 const approved=(await first('SELECT approved_at FROM satisfaction_refund_approvals WHERE review_id=?',pending.reviewId)).approved_at;
 const completion={eventId:'evt_billing_refund',refundId:'re_billing_fixture',paymentId:purchase.paymentId,customerId:purchase.customerId,subscriptionId:purchase.subscriptionId,workspaceId:refundWorkspace,currency:'USD',refundStatus:'succeeded',subscriptionStatus:'cancelled',refundedMinor:1500,refundAmountMinor:1500,completedAt:approved};
 const completedNow=Math.floor(Date.now()/1000);
 assert.deepEqual(await completeSatisfactionRefund(DB,{snapshot:completion,now:completedNow}),{applied:true});
 assert.deepEqual(await completeSatisfactionRefund(DB,{snapshot:completion,now:completedNow}),{applied:false,reason:'already_applied'});
 assert.equal((await first('SELECT status FROM refund_reviews WHERE id=?',pending.reviewId)).status,'completed');
 assert.equal((await first('SELECT refunded_minor FROM payment_ledger WHERE provider_payment_id=?',purchase.paymentId)).refunded_minor,1500);
 assert.equal((await first('SELECT plan_key FROM billing_accounts WHERE workspace_id=?',refundWorkspace)).plan_key,'free');
 assert.equal(await count('account_restrictions',"account_id=? AND kind='paid_cooldown'",buyer),1);
 assert.equal(await count('account_restrictions',"account_id=? AND kind='permanent'",buyer),0);
 assert.deepEqual(await first('SELECT * FROM billing_accounts WHERE workspace_id=?',renewalWorkspace),billingBefore);
 const principal={accountId:admin},authorizeAdmin=subject=>subject===principal;
 await createFraudReview(DB,{principal,authorizeAdmin,reviewId:'billing_fraud_fixture',accountId:buyer,evidenceRef:'fictional_evidence',category:'other',now:completedNow});
 assert.deepEqual(await decideFraudReview(DB,{principal,authorizeAdmin,reviewId:'billing_fraud_fixture',outcome:'dismissed',now:completedNow}),{recorded:true});
 assert.equal(await count('account_restrictions',"account_id=? AND kind='permanent'",buyer),0);
 assert.deepEqual((await DB.prepare('PRAGMA foreign_key_check').all()).results,[]);
 console.log('PASS: real D1 billing confirmation for activation, renewal, notice, tip, refund request/approval/completion and fraud review; no provider or real payment used.');
}
