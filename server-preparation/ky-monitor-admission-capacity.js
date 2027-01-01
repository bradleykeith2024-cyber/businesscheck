// Candidate initial Kentucky commercial admission ceiling. Read-only capacity
// check plus the exact SQL predicate for the atomic reservation INSERT.
// Do not increase without measured scheduler, D1 and Stripe coverage proof.
// Historical completed checkout attempts remain in the monitor's scan.
export const KY_MONITOR_ADMISSION_CAPACITY_SQL = `
 (SELECT count(*) FROM (
   SELECT 1 FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
   WHERE m.environment='live' AND m.mode='stripe_automatic_exclusive'
   AND a.state IN ('creating','open','uncertain','completed') LIMIT 9
 )) < 9
 AND (SELECT count(*) FROM (SELECT 1 FROM live_ky_renewal_releases LIMIT 101)) <= 100
 AND (SELECT count(*) FROM (SELECT 1 FROM live_ky_refund_releases LIMIT 101)) <= 100
 AND (SELECT count(*) FROM (SELECT 1 FROM live_tax_refund_observations LIMIT 101)) <= 100
`;

// Conservative counts include all refund observations, even those covered by
// a release. New admissions stop before the eight-page scan budget is reached.
// Renewal/refund processing is not blocked or modified by this helper.
export async function kyMonitorNewAdmissionCapacity(db){
 try{
  const r=await db.prepare(`SELECT CASE WHEN ${KY_MONITOR_ADMISSION_CAPACITY_SQL} THEN 1 ELSE 0 END AS available`).first();
  return r?.available===1;
 }catch{return false;}
}
