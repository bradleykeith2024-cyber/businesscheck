import {assessLiveReserve} from './live-refund-reserve.js';

// Read-only reconciliation calculator. It never reads credentials, talks to
// Stripe, authorizes a payout, or treats an operator assertion as provider proof.
const integer = n => Number.isSafeInteger(n) && n >= 0;
const identity = (v,prefix) => typeof v === 'string' && v.startsWith(prefix) && /^[A-Za-z0-9_]{4,200}$/.test(v);
const fresh = (t,now) => integer(t) && t <= now && now-t <= 900;
function sum(a,b) {
  const n=a+b;
  if (!integer(n)) throw Error('Invalid reserve sum');
  return n;
}
const denied = reason => ({reviewReady:false,reason,reviewCeilingMinor:0,verifiedSpendableMinor:0});

// Inputs must come from a complete, same-account USD reconciliation of
// provider captures (including renewals), refunds, disputes, settlement,
// tax, prior payout allocations and actual available balance. No pending
// balance can be included. Unallocated/non-subscription obligations and
// payouts not yet debited must be included in otherObligationsMinor.
export function reviewRollingRefundReserve(snapshot) {
  try {
    const {now,observedAt,manualPayoutsVerified,coverageComplete,
      ledgerReconciled,availableBalanceMinor,otherObligationsMinor,
      liquidityBufferMinor,payments,currency,mode,accountModeVerified}=snapshot;
    if (!integer(now)||!fresh(observedAt,now)||currency!=='USD'||
      !['live','sandbox'].includes(mode)||accountModeVerified!==true||
      manualPayoutsVerified!==true||coverageComplete!==true||
      ledgerReconciled!==true||!integer(availableBalanceMinor)||
      !integer(otherObligationsMinor)||!integer(liquidityBufferMinor)||
      !Array.isArray(payments)) return denied('incomplete_or_stale_snapshot');
    const seen=new Set(),transactions=new Set();
    let grossHold=0,taxHold=0,candidate=0;
    for (const p of payments) {
      if (!p||!identity(p.paymentId,'pi_')||seen.has(p.paymentId)||
        !['initial','renewal'].includes(p.kind)||p.currency!=='USD'||p.mode!==mode||
        !integer(p.taxRemainingMinor)||!integer(p.refundedMinor)||
        !integer(p.grossMinor)||p.taxRemainingMinor>p.grossMinor||
        !integer(p.priorReleasedMinor)||!fresh(p.riskObservedAt,now)||
        p.captureEvidenceVerified!==true||p.fullyReconciled!==true||
        !integer(p.paidAt)||p.paidAt>p.riskObservedAt||
        p.priorReleasedMinor>p.grossMinor) return denied('invalid_or_duplicate_payment');
      seen.add(p.paymentId);
      if (p.settlement) {
        const t=p.settlement;
        if (!identity(t.balanceTransactionId,'txn_')||
          transactions.has(t.balanceTransactionId)||t.mode!==mode||
          !fresh(t.observedAt,now)||t.paymentId!==p.paymentId||
          !['pending','available'].includes(t.status)||
          t.grossMinor!==p.grossMinor||!integer(t.feeMinor)||
          !integer(t.netMinor)||t.netMinor!==p.grossMinor-t.feeMinor||
          !integer(t.availableOn)||t.observedAt<p.paidAt||
          (t.status==='available'&&t.availableOn>now))
          return denied('invalid_or_duplicate_settlement');
        transactions.add(t.balanceTransactionId);
      } else if(p.priorReleasedMinor!==0) return denied('unreconciled_prior_payout');
      const a=assessLiveReserve({...p,now});
      // Refund principal holds already include any related tax; add only tax
      // not covered by that principal. For partial/full reversals the caller
      // must reconcile the exact remaining tax liability before any review.
      const extraTax=Math.max(0,p.taxRemainingMinor-a.requiredHoldMinor);
      const netCandidate=Math.max(0,a.eligibleForReserveReleaseReviewMinor-p.taxRemainingMinor);
      // Historical payout allocations must not be counted again. An earlier
      // legitimate payout does not waive a newly opened refund/dispute hold.
      if(p.priorReleasedMinor>(p.settlement?.netMinor??0))
        return denied('unreconciled_prior_payout');
      grossHold=sum(grossHold,a.requiredHoldMinor);
      taxHold=sum(taxHold,extraTax);
      candidate=sum(candidate,Math.max(0,netCandidate-p.priorReleasedMinor));
    }
    const protectedMinor=sum(sum(grossHold,taxHold),sum(otherObligationsMinor,liquidityBufferMinor));
    const gap=Math.max(0,protectedMinor-availableBalanceMinor);
    const ceiling=Math.min(candidate,Math.max(0,availableBalanceMinor-protectedMinor));
    return {reviewReady:true,reason:gap?'reserve_shortfall':'review_only',
      mode,paymentCount:seen.size,grossHoldMinor:grossHold,additionalTaxHoldMinor:taxHold,
      otherObligationsMinor,liquidityBufferMinor,protectedMinor,
      availableBalanceMinor,reserveShortfallMinor:gap,
      eligibleUnallocatedNetMinor:candidate,reviewCeilingMinor:ceiling,
      // No release or provider evidence is established by this calculation.
      verifiedSpendableMinor:0};
  } catch { return denied('invalid_reserve_snapshot'); }
}
