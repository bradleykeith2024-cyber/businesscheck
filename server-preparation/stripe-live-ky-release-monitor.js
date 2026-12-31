// Read-only, bounded operator monitor. It cannot release or retry a provider
// write, mark a refund paid, change entitlement, or declare launch readiness.
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const t=v=>Number.isSafeInteger(v)&&v>=0;
const denied=()=>({monitorComplete:false,paymentAllowed:false,reason:'release_monitor_unavailable'});
const sources={
 renewal:`SELECT r.*,p.payment_id AS signed_payment,p.subscription_id AS signed_subscription,p.attempt_id AS signed_attempt,p.previous_end AS signed_previous,p.period_end AS signed_end,p.base_minor AS signed_base,p.tax_minor AS signed_tax,p.gross_minor AS signed_gross,p.kind AS signed_kind
  FROM live_ky_renewal_releases r LEFT JOIN subscription_tax_payments p ON p.invoice_id=r.invoice_id
  WHERE r.invoice_id>? ORDER BY r.invoice_id LIMIT ?`,
 refund:`SELECT r.*,o.refund_id AS observed_refund,o.invoice_id AS observed_invoice,o.charge_id AS observed_charge,o.provider_account_id AS observed_account,o.review_id AS observed_review,o.gross_minor AS observed_gross,
  c.provider_refund_id AS completed_refund,c.amount_minor AS completed_gross,c.event_id AS completed_event,o.event_id AS observed_event,e.refund_id AS receipt_refund,e.reversed_gross_minor,p.refunded_minor,rv.status AS review_status
  FROM live_ky_refund_releases r LEFT JOIN live_tax_refund_observations o ON o.payment_id=r.payment_id
  LEFT JOIN live_tax_refund_receipts e ON e.payment_id=r.payment_id LEFT JOIN satisfaction_refund_completions c ON c.payment_id=r.payment_id
  LEFT JOIN payment_ledger p ON p.provider_payment_id=r.payment_id LEFT JOIN refund_reviews rv ON rv.id=r.review_id
  WHERE r.review_id>? ORDER BY r.review_id LIMIT ?`,
 observation:`SELECT o.*,c.provider_refund_id AS completed_refund,c.amount_minor AS completed_gross,c.event_id AS completed_event,e.refund_id AS receipt_refund,e.reversed_gross_minor,p.refunded_minor,rv.status AS review_status
  FROM live_tax_refund_observations o LEFT JOIN live_ky_refund_releases r ON r.payment_id=o.payment_id
  LEFT JOIN live_tax_refund_receipts e ON e.payment_id=o.payment_id LEFT JOIN satisfaction_refund_completions c ON c.payment_id=o.payment_id
  LEFT JOIN payment_ledger p ON p.provider_payment_id=o.payment_id LEFT JOIN refund_reviews rv ON rv.id=o.review_id
  WHERE r.payment_id IS NULL AND o.review_id>? ORDER BY o.review_id LIMIT ?`
};
const exactCompletion=(r,refund,event)=>r.completed_refund===refund&&r.receipt_refund===refund&&r.completed_gross===r.gross_minor&&r.reversed_gross_minor===-r.gross_minor&&r.refunded_minor===r.gross_minor&&r.completed_event===event&&r.review_status==='completed';
function classify(kind,r,now){
 if(kind==='renewal'){
  if(!id(r.invoice_id,'in_')||!t(r.updated_at)||r.updated_at>now)return null;
  const s=r.signed_payment!==null;
  const matching=s&&r.payment_id===r.signed_payment&&r.subscription_id===r.signed_subscription&&r.attempt_id===r.signed_attempt&&r.previous_end===r.signed_previous&&r.period_end===r.signed_end&&r.base_minor===r.signed_base&&r.tax_minor===r.signed_tax&&r.gross_minor===r.signed_gross&&r.signed_kind==='renewal';
  let reason;
  if(s&&(!matching||r.state!=='submitted'))reason='signed_payment_conflict_review';
  else if(r.state==='uncertain')reason='uncertain_never_retry';
  else if(r.state==='submitted')reason=s?'reconciled':now-r.updated_at>300?'signed_payment_missing':'awaiting_signed_payment';
  else if(r.state==='finalized')reason=now>r.previous_end+604800?'release_expired_review':'operator_payment_review';
  else if(['reserved','finalizing','charging'].includes(r.state))reason=now-r.updated_at>120?'stalled_never_retry':'operation_in_progress';
  else return null;
  return {reference:r.invoice_id,state:r.state,reason};
 }
 if(!local(r.review_id))return null;
 if(kind==='observation'){
  if(!t(r.observed_at)||r.observed_at>now||!id(r.refund_id,'re_'))return null;
  const complete=exactCompletion(r,r.refund_id,r.event_id);
  const any=r.receipt_refund!==null||r.completed_refund!==null||r.refunded_minor!==0;
  return {reference:r.review_id,state:'observed',reason:complete?'reconciled_external_review':any?'completion_conflict_review':'external_refund_tax_report_review'};
 }
 if(!t(r.updated_at)||r.updated_at>now)return null;
 const observed=r.observed_refund!==null;
 const match=observed&&r.observed_review===r.review_id&&r.observed_invoice===r.invoice_id&&r.observed_charge===r.charge_id&&r.observed_account===r.provider_account_id&&r.observed_gross===r.gross_minor;
 const any=r.receipt_refund!==null||r.completed_refund!==null||r.refunded_minor!==0;
 let reason;
 if(r.state==='uncertain')reason='uncertain_never_retry';
 else if(observed&&(!match||r.state!=='submitted'||r.refund_id!==r.observed_refund))reason='refund_evidence_conflict_review';
 else if(r.state==='submitted')reason=observed?(exactCompletion(r,r.refund_id,r.observed_event)?'reconciled':any?'completion_conflict_review':'tax_report_review_required'):now-r.updated_at>300?'signed_refund_missing':'awaiting_signed_refund';
 else if(any)reason='completion_conflict_review';
 else if(r.state==='canceled')reason='operator_refund_review';
 else if(['canceling','refunding'].includes(r.state))reason=now-r.updated_at>120?'stalled_never_retry':'operation_in_progress';
 else return null;
 return {reference:r.review_id,state:r.state,reason};
}
export async function inspectKyCommercialReleases({db,kind,cursor='',limit=20,now}={}){
 try{
  if(!db||!Object.hasOwn(sources,kind)||!t(now)||!Number.isSafeInteger(limit)||limit<1||limit>50||
   (cursor!==''&&!(kind==='renewal'?id(cursor,'in_'):local(cursor))))return denied();
  const marker=await db.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return denied();
  const r=await db.prepare(sources[kind]).bind(cursor,limit+1).all();
  if(r?.success!==true||!Array.isArray(r.results)||r.results.length>limit+1)return denied();
  const key=kind==='renewal'?'invoice_id':'review_id';
  if(r.results.some((x,i)=>!(kind==='renewal'?id(x[key],'in_'):local(x[key]))||x[key]<=(i?r.results[i-1][key]:cursor)))return denied();
  const rows=r.results.slice(0,limit),items=rows.map(x=>classify(kind,x,now));
  if(items.some(x=>!x))return denied();
  const hasMore=r.results.length>limit;
  return {monitorComplete:!hasMore,hasMore,nextCursor:hasMore?items.at(-1).reference:null,checked:items.length,items,paymentAllowed:false};
 }catch{return denied();}
}
