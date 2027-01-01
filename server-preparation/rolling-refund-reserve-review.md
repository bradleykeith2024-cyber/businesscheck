# Rolling refund reserve — independent manual review

Keep paid registration and checkout closed until commercial gates pass.
This is an accounting review, not escrow, payout authorization, an automatic
payout schedule, or proof that a provider has segregated money.

## Operating procedure

1. Verify the intended live Stripe account and Manual payout setting in the
   authenticated Stripe dashboard. Do not use automatic or instant payouts.
   No real transactions are necessary for this verification.
2. Reconcile the entire USD payments balance (including any previously
   released proceeds, other payment purposes, outstanding payout debits,
   refunds, disputes, fees, tax reversals, and other obligations). Incomplete
   pagination, stale information, unexplained difference, or uncertain payout
   must stop the review. Pending Stripe balances are not available liquidity.
3. For every captured subscription payment, initial or renewal, match the
   immutable application receipt and provider invoice/payment intent/charge,
   exact captured gross, refund total, tax remainder, settlement transaction
   and available date, with no ambiguous identity. Require verified automatic
   capture and a verified paid timestamp not earlier than capture; use the
   later timestamp if reconciliation establishes both timestamps.
4. Use recent dashboard/API evidence for unresolved refunds, disputes and
   fraud warnings. Reconcile tax liability after partial or full refunds;
   treat uncertain cases as incomplete, not as zero. Withhold the remaining
   gross on partial refunds until an independent review; hold all unresolved
   net proceeds and maintain the gross refund obligation. Unknown or unrelated
   funds must be protected separately, not treated as earned proceeds.
5. Record previously allocated payouts to each payment, and include any
   pending payout debits not reflected in available balance as other
   obligations. Do not subtract a payout that is already reflected twice.
   Require a reviewed contingency for unsettled or fee-short refunds and
   post-window disputes. The tool does not establish a sufficient buffer.
6. Prepare a private local JSON snapshot and invoke
   `node scripts/review-rolling-refund-reserve.mjs /private/path/snapshot.json`.
   Never commit actual snapshots or send them to CI. Output is aggregate
   cents only, not payment identities. Currency must be USD.
   Manual payout, complete coverage and ledger reconciliation flags are
   operator assertions; they do not establish their own evidence. Verify the account and exact mode independently; never mix sandbox and live evidence.
7. The review ceiling is the lesser of unallocated matured eligible net
   proceeds and balance above all gross holds, separate tax obligations,
   other obligations and liquidity buffer. It is zero for incomplete
   evidence or a reserve shortfall. No automatic payout. Before any separate,
   explicitly approved manual payout, refresh all evidence and recompute;
   reconcile its exact result and allocation. A concurrent balance change or
   failed/ambiguous payout must stop and be independently reconciled, never
   retried mechanically.

## Fictional input contract

The root object provides observedAt (Unix seconds, max 15 minutes old),
manualPayoutsVerified, coverageComplete, ledgerReconciled,
availableBalanceMinor, otherObligationsMinor, liquidityBufferMinor,
currency: USD, mode (live or sandbox), accountModeVerified, payments. Each payment object supplies paymentId, mode (same independently verified account mode), kind
(initial or renewal), currency, grossMinor, refundedMinor, taxRemainingMinor,
priorReleasedMinor, paidAt, riskObservedAt, hasUnresolvedRefund,
hasUnresolvedRisk, captureEvidenceVerified, fullyReconciled, and settlement
(null if absent, else paymentId, mode (same independently verified mode), balanceTransactionId, status, grossMinor,
feeMinor, netMinor, availableOn, observedAt). All times are Unix seconds, all
money amounts are nonnegative integer cents. Do not fabricate evidence.
The CLI takes the real clock; tests use fictional clocks and IDs.

Required separate operational acceptance: independent Stripe manual setting
and readback, complete settlement/risk evidence and real balance coverage,
sandbox timed test and failed-payout accounting, refund timing/liquidity
coverage, owner-approved payout review without authorizing a live payout.
A test or review result is not commercial launch permission.
