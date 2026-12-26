// Read-only refund reserve estimator. Uses provider-confirmed ledger principal,
// not the provider's settlement balance or a bank account. Never moves funds.
export const GUARANTEE_SECONDS = 14 * 86400;

// A payment remains reserved throughout the inclusive 14-day guarantee.
// Hold uncertain or unresolved receipts conservatively even after the window.
// The underlying ledger uses UTC timestamps with second precision.
export async function refundReserveReport(db, now) {
  if (!db || !Number.isSafeInteger(now) || now < 0) throw Error('Invalid reserve snapshot');
  const result = await db.prepare(`
    WITH classified AS (
      SELECT p.currency,
             p.gross_minor - p.refunded_minor AS principal,
             CASE
               WHEN p.status = 'disputed'
                 OR EXISTS (
                   SELECT 1 FROM refund_reviews r
                   WHERE r.provider_payment_id = p.provider_payment_id
                     AND (r.status IN ('pending','approved') OR (r.status = 'completed' AND r.reason_category = 'satisfaction'))
                 )
                 OR EXISTS (
                   SELECT 1 FROM payment_dispute_observations d
                   WHERE d.payment_id = p.provider_payment_id
                     AND d.provider_status NOT IN ('won','warning_closed')
                     AND NOT EXISTS (
                       SELECT 1 FROM payment_dispute_observations later
                       WHERE later.dispute_id = d.dispute_id
                         AND later.observed_at > d.observed_at
                     )
                 )
                 THEN 'review'
               WHEN strftime('%s', p.received_at) IS NULL
                 OR strftime('%Y-%m-%dT%H:%M:%SZ', p.received_at) <> p.received_at
                 OR CAST(strftime('%s', p.received_at) AS INTEGER) < 0
                 OR CAST(strftime('%s', p.received_at) AS INTEGER) > ?1
                 THEN 'unverified'
               WHEN ?1 - CAST(strftime('%s', p.received_at) AS INTEGER) <= ?2
                 THEN 'window'
               ELSE 'settlement'
             END AS bucket
      FROM payment_ledger p
      WHERE p.purpose = 'subscription'
        AND p.status IN ('succeeded','disputed')
        AND p.gross_minor > p.refunded_minor
    )
    SELECT currency, COUNT(*) AS receiptCount, SUM(principal) AS outstandingMinor,
           SUM(CASE WHEN bucket = 'window' THEN principal ELSE 0 END) AS windowMinor,
           SUM(CASE WHEN bucket = 'review' THEN principal ELSE 0 END) AS reviewMinor,
           SUM(CASE WHEN bucket = 'unverified' THEN principal ELSE 0 END) AS unverifiedMinor,
           SUM(CASE WHEN bucket = 'settlement' THEN principal ELSE 0 END) AS awaitingSettlementMinor
    FROM classified GROUP BY currency ORDER BY currency
  `).bind(now, GUARANTEE_SECONDS).all();
  if (result?.success !== true || !Array.isArray(result.results)) throw Error('Reserve snapshot unavailable');
  const seen = new Set();
  const groups = result.results.map(row => {
    const {currency, receiptCount, outstandingMinor, windowMinor, reviewMinor, unverifiedMinor, awaitingSettlementMinor} = row;
    const values = [receiptCount, outstandingMinor, windowMinor, reviewMinor, unverifiedMinor, awaitingSettlementMinor];
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || seen.has(currency)
      || !values.every(n => Number.isSafeInteger(n) && n >= 0) || receiptCount === 0 || outstandingMinor === 0)
      throw Error('Invalid reserve snapshot');
    seen.add(currency);
    const heldMinor = windowMinor + reviewMinor + unverifiedMinor;
    if (!Number.isSafeInteger(heldMinor) || heldMinor + awaitingSettlementMinor !== outstandingMinor)
      throw Error('Reserve snapshot does not reconcile');
    return {currency, receiptCount, outstandingMinor, windowMinor, reviewMinor, unverifiedMinor,
      heldMinor, awaitingSettlementMinor, spendableMinor: null};
  });
  return {asOf: now, guaranteeSeconds: GUARANTEE_SECONDS, groups,
    bankingVerified: false, fundsMoved: false};
}
