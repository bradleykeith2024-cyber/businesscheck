// Internal monitoring queries. Never expose without verified platform-owner authorization.
export async function ownerSummary(db,verifiedPrincipal,authorizeOwner,period){
 if(typeof authorizeOwner!=='function'||!verifiedPrincipal||!(await authorizeOwner(verifiedPrincipal)))throw Error('Forbidden');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw Error('Invalid period');
 const queries=[
 db.prepare('SELECT COUNT(*) AS total FROM workspaces'),
 db.prepare('SELECT plan_key,status,COUNT(*) AS total FROM billing_accounts GROUP BY plan_key,status'),
 db.prepare('SELECT COALESCE(SUM(ai_requests),0) AS ai_requests,COALESCE(SUM(search_requests),0) AS search_requests,COALESCE(SUM(reserved_cost_micros),0) AS reserved_cost_micros FROM usage_periods WHERE period_key=?').bind(period),
 db.prepare("SELECT reason_category,COUNT(*) AS total FROM refund_reviews WHERE status='pending' GROUP BY reason_category")
 ];
 const [workspaces,billing,usage,refunds]=await db.batch(queries);
 return {period,workspaces:workspaces.results[0]?.total??0,billing:billing.results,usage:usage.results[0],pendingRefunds:refunds.results};
}
