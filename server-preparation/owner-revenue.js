// Internal aggregate query; provider-confirmed payments only.
export async function ownerRevenue(db,principal,authorizeOwner,start,end){
 if(!principal||typeof authorizeOwner!=='function'||!(await authorizeOwner(principal)))throw Error('Forbidden');
 if(!Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end))||Date.parse(start)>=Date.parse(end))throw Error('Invalid range');
 return (await db.prepare("SELECT currency,purpose,SUM(gross_minor) AS gross_minor,SUM(refunded_minor) AS refunded_minor,SUM(CASE WHEN fee_minor IS NULL THEN 1 ELSE 0 END) AS unknown_fees,CASE WHEN COUNT(fee_minor)=COUNT(*) THEN SUM(fee_minor) ELSE NULL END AS fee_minor FROM payment_ledger WHERE status='succeeded' AND received_at>=? AND received_at<? GROUP BY currency,purpose").bind(new Date(start).toISOString(),new Date(end).toISOString()).all()).results;
}
