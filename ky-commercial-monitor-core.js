// Pure, read-only operator scan. The authenticated caller supplies only a page
// reader. No persistence, network destination, credentials or provider writes.
const kinds=Object.freeze(['hold','renewal','refund','observation']);
const limits=Object.freeze({hold:10,renewal:50,refund:50,observation:50});
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const invoice=v=>typeof v==='string'&&/^in_[A-Za-z0-9_]{1,197}$/.test(v);
const valid=(kind,v)=>kind==='renewal'?invoice(v):local(v);
const keys=(v,expected)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===expected.length&&expected.every(k=>Object.hasOwn(v,k));
const healthy=new Set(['reconciled','reconciled_external_review']);
const reasons={
 hold:new Set(['missing_admission','checkout_recovery_required','checkout_identity_review','expiry_reconciliation_required','payment_reconciliation_required','subscription_identity_review','paid_checkout_reconciliation_required','renewal_hold_missing','subscription_status_review','provider_read_unverified']),
 renewal:new Set(['signed_payment_conflict_review','uncertain_never_retry','reconciled','signed_payment_missing','awaiting_signed_payment','release_expired_review','operator_payment_review','stalled_never_retry','operation_in_progress']),
 refund:new Set(['uncertain_never_retry','refund_evidence_conflict_review','reconciled','completion_conflict_review','tax_report_review_required','signed_refund_missing','awaiting_signed_refund','operator_refund_review','stalled_never_retry','operation_in_progress']),
 observation:new Set(['reconciled_external_review','completion_conflict_review','external_refund_tax_report_review'])
};
const states={renewal:new Set(['uncertain','submitted','finalized','reserved','finalizing','charging']),refund:new Set(['uncertain','submitted','canceled','canceling','refunding']),observation:new Set(['observed'])};
function validate(kind,p,cursor,limit){
 const hold=kind==='hold',field=hold?'issues':'items';
 if(!keys(p,['monitorComplete','hasMore','nextCursor','checked',field,'paymentAllowed'])||p.paymentAllowed!==false||
  typeof p.hasMore!=='boolean'||p.monitorComplete!==!p.hasMore||!Number.isSafeInteger(p.checked)||p.checked<0||p.checked>limit||
  !Array.isArray(p[field])||(hold?p[field].length>p.checked:p[field].length!==p.checked))throw Error('invalid_page');
 if(p.hasMore?(p.checked!==limit||!valid(kind,p.nextCursor)||p.nextCursor<=cursor):p.nextCursor!==null)throw Error('invalid_page');
 let previous=cursor;
 const rows=[];
 for(const item of p[field]){
  if(!keys(item,hold?['attemptId','reason']:['reference','state','reason']))throw Error('invalid_page');
  const reference=hold?item.attemptId:item.reference;
  if(!valid(kind,reference)||reference<=previous||(p.hasMore&&reference>p.nextCursor)||!reasons[kind].has(item.reason)||(!hold&&!states[kind].has(item.state)))throw Error('invalid_page');
  previous=reference;
  if(!healthy.has(item.reason))rows.push({kind,reference,reason:item.reason});
 }
 if(!hold&&p.hasMore&&previous!==p.nextCursor)throw Error('invalid_page');
 return {checked:p.checked,rows,done:!p.hasMore,next:p.nextCursor};
}
const incomplete=(reason,pages)=>({complete:false,reason,pages,paymentAllowed:false});
// Leave capacity in the 30-request/5-min rate window. Round-robin to avoid
// starving less-populated categories. A bounded/incomplete scan is never clean.
// These pages are live observations, not a transactionally consistent snapshot.
export async function scanKyCommercialMonitor(readPage,{maxPages=24}={}){
 let pages=0;
 if(typeof readPage!=='function'||!Number.isSafeInteger(maxPages)||maxPages<4||maxPages>24)return incomplete('invalid_scan',pages);
 const progress=kinds.map(kind=>({kind,cursor:'',done:false,checked:0,reviews:[]}));
 while(progress.some(s=>!s.done)){
  for(const s of progress){
   if(s.done)continue;
   if(pages>=maxPages)return incomplete('scan_budget_reached',pages);
   ++pages;
   let page;
   try{page=await readPage({action:'monitor',kind:s.kind,cursor:s.cursor,limit:limits[s.kind]});}
   catch(e){return incomplete(e?.status===401||e?.status===403?'access_denied':e?.status===429?'rate_limited':'monitor_unavailable',pages);}
   let result;
   try{result=validate(s.kind,page,s.cursor,limits[s.kind]);}catch{return incomplete('invalid_page',pages);}
   // A classified provider read failure is a coverage gap, not a completed review.
   if(s.kind==='hold'&&result.rows.some(row=>row.reason==='provider_read_unverified'))return incomplete('provider_read_unverified',pages);
   s.checked+=result.checked;s.reviews.push(...result.rows);s.done=result.done;s.cursor=result.next;
  }
 }
 return {complete:true,paymentAllowed:false,pages,categories:progress.map(({kind,checked,reviews})=>({kind,checked,reviewCount:reviews.length})),reviews:progress.flatMap(s=>s.reviews)};
}

// Redacted manual handoff. Only fixed status/category labels and bounded
// integer counts are serialized; no arbitrary text or record references.
// Any malformed or incomplete input produces a generic review-needed notice.
export function formatKyMonitorAlert(scan){
 const failed='BusinessCheck AI — commercial monitoring\nSeverity: review required\nCoverage: incomplete or unverified\nAction: operator review required. Do not initiate a provider action.';
 try{
  if(!keys(scan,['complete','paymentAllowed','pages','categories','reviews'])||scan.complete!==true||scan.paymentAllowed!==false||
   !Number.isSafeInteger(scan.pages)||scan.pages<4||scan.pages>24||!Array.isArray(scan.categories)||scan.categories.length!==4||!Array.isArray(scan.reviews)||scan.reviews.length>1200)return failed;
  const counts={hold:0,renewal:0,refund:0,observation:0};
  const seen=new Set();
  for(const v of scan.reviews){
   if(!keys(v,['kind','reference','reason'])||!kinds.includes(v.kind)||!valid(v.kind,v.reference)||!reasons[v.kind].has(v.reason)||healthy.has(v.reason)||v.reason==='provider_read_unverified')return failed;
   const key=v.kind+':'+v.reference;if(seen.has(key))return failed;seen.add(key);counts[v.kind]++;
  }
  const labels={hold:'Checkout holds',renewal:'Renewal releases',refund:'Refund releases',observation:'External refund observations'};
  let checked=0,total=0;
  const lines=[];
  for(let i=0;i<kinds.length;i++){
   const c=scan.categories[i],kind=kinds[i];
   if(!keys(c,['kind','checked','reviewCount'])||c.kind!==kind||!Number.isSafeInteger(c.checked)||c.checked<0||c.checked>limits[kind]*scan.pages||
    !Number.isSafeInteger(c.reviewCount)||c.reviewCount<0||c.reviewCount>c.checked||c.reviewCount!==counts[kind])return failed;
   checked+=c.checked;total+=c.reviewCount;lines.push(labels[kind]+': '+c.reviewCount+' review item(s)');
  }
  if(checked>50*scan.pages||total!==scan.reviews.length)return failed;
  return ['BusinessCheck AI — commercial monitoring','Severity: '+(total?'review required':'no review items reported'),'Coverage: completed scan (not a transactional snapshot)',...lines,
   total?'Action: operator review required. Do not initiate a provider action.':'Action: retain coverage record. This is not launch approval.'].join('\n');
 }catch{return failed;}
}
