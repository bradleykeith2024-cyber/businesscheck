import {liveLedgerPayment,verifiedLiveCharge} from './stripe-live-risk.js';
import {liveWebhookConfig,liveStripeReader} from './stripe-live-payment-reconciliation.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
const n=v=>Number.isSafeInteger(v)&&v>=0;
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(v);
export const REFUND_RESERVE_SECONDS=14*86400;

// Only an authenticated server-side caller may initiate this inspection.
// It performs provider GETs and stores evidence; never moves money.
export async function inspectLivePaymentSettlement({env,request,paymentId,now,fetcher=fetch,id=crypto.randomUUID()}){
 try{
  if(!n(now)||typeof id!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(id)||!valid(paymentId,'pi_'))return {recorded:false};
  const cfg=await liveWebhookConfig(request,env);
  if(!cfg)return {recorded:false};
  const payment=await liveLedgerPayment(cfg.db,paymentId);
  if(!payment)return {recorded:false};
  const get=await liveStripeReader({...cfg,fetcher});
  const pi=await get('payment_intents/'+paymentId);
  if(pi?.id!==paymentId||pi.object!=='payment_intent'||pi.livemode!==true||!valid(pi.latest_charge,'ch_'))return {recorded:false};
  const verified=await verifiedLiveCharge({db:cfg.db,get,chargeId:pi.latest_charge,paymentId});
  const charge=verified?.charge;
  if(!charge||!valid(charge.balance_transaction,'txn_'))return {recorded:false};
  const t=await get('balance_transactions/'+charge.balance_transaction);
  // Balance Transaction objects may omit livemode; account, source and exact
  // live Charge/PaymentIntent establish their mode without guessing.
  if(t?.id!==charge.balance_transaction||t.object!=='balance_transaction'||t.livemode===false||t.source!==charge.id||t.currency!=='usd'||t.amount!==payment.gross_minor||!n(t.fee)||!n(t.net)||t.net!==t.amount-t.fee||!['pending','available'].includes(t.status)||!n(t.available_on)||t.balance_type!=null&&t.balance_type!=='payments'||t.status==='available'&&t.available_on>now)return {recorded:false};
  const r=await cfg.db.prepare(`INSERT INTO live_payment_settlement_observations(id,payment_id,charge_id,balance_transaction_id,gross_minor,fee_minor,net_minor,provider_status,available_on,observed_at)
 VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id,payment_id,balance_transaction_id`).bind(id,paymentId,charge.id,t.id,t.amount,t.fee,t.net,t.status,t.available_on,now).run();
  return {recorded:confirmedBillingWrite(r,{id,payment_id:paymentId,balance_transaction_id:t.id})};
 }catch{return {recorded:false};}
}

// Conservative accounting only. Hold the unrefunded GROSS principal, not the
// fee-reduced net amount. A pending review, any unresolved risk observation,
// old evidence, or absent settlement prevents release candidacy. Even a
// candidate is NOT withdrawable until actual segregated-funds reconciliation.
export function assessLiveReserve({grossMinor,refundedMinor,paidAt,now,settlement,hasUnresolvedRefund,hasUnresolvedRisk}){
 if(![grossMinor,refundedMinor,paidAt,now].every(n)||grossMinor<=0||refundedMinor>grossMinor||paidAt>now||typeof hasUnresolvedRefund!=='boolean'||typeof hasUnresolvedRisk!=='boolean')throw Error('Invalid reserve accounting inputs');
 const outstanding=grossMinor-refundedMinor,holdUntil=paidAt+REFUND_RESERVE_SECONDS;
 if(!n(holdUntil))throw Error('Invalid holding period');
 const recent=settlement&&settlement.status==='available'&&settlement.grossMinor===grossMinor&&n(settlement.feeMinor)&&n(settlement.netMinor)&&settlement.netMinor===grossMinor-settlement.feeMinor&&n(settlement.availableOn)&&settlement.availableOn<=now&&n(settlement.observedAt)&&settlement.observedAt>=paidAt&&settlement.observedAt<=now&&now-settlement.observedAt<=86400;
 const releasedCandidate=now>=holdUntil&&!hasUnresolvedRefund&&!hasUnresolvedRisk&&refundedMinor===0&&recent;
 return {grossPrincipalOutstandingMinor:outstanding,holdUntil,requiredHoldMinor:releasedCandidate?0:outstanding,eligibleForReserveReleaseReviewMinor:releasedCandidate?settlement.netMinor:0,verifiedSpendableMinor:0};
}
