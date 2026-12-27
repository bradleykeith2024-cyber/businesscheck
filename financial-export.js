import {summarizeFinances} from './financial-summary.js';
import {paymentAuditEntries} from './server-preparation/financial-validation.js';
const cell=value=>{
 let s=String(value??'');
 if(typeof value==='string'&&/^[\s\uFEFF]*[=+\-@]/u.test(s))s="'"+s;
 return '"'+s.replace(/"/g,'""')+'"';
};
const csv=rows=>rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
const dollars=cents=>cents/100;
export function financialSummaryCSV(drafts,performance,month=''){
 const s=summarizeFinances(drafts,performance,month);
 return csv([['Period','Metric','Amount (USD)'],[month||'All time','Recorded payments',dollars(s.received)],[month||'All time','Recorded expenses',dollars(s.expenses)],[month||'All time','Net recorded cash flow',dollars(s.balance)],['All time','Outstanding invoices',dollars(s.outstanding)],...Object.entries(s.categories).sort(([a],[b])=>a.localeCompare(b)).map(([name,value])=>[month||'All time',name,dollars(value)])]);
}
export function financialTransactionsCSV(drafts,performance,month=''){
 summarizeFinances(drafts,performance,month);
 const rows=[];
 for(const i of drafts.invoices||[]){
  if(i.status==='void'){
   const date=new Date(i.voidedAt).toISOString().slice(0,10);
   if(!month||date.slice(0,7)===month)rows.push([date,'Invoice void','Invoice voided without recorded payments; no money moved; recorded '+i.voidedAt,i.id,0]);
   continue;
  }
  if(i.status!=='issued')continue;
  for(const p of paymentAuditEntries(i)){
   const date=new Date(p.effectiveAt).toISOString().slice(0,10);
   if(!month||date.slice(0,7)===month)rows.push([date,p.kind==='correction'?'Payment correction':'Payment',p.kind==='correction'?'Clerical correction of '+p.paymentId+'; recorded '+p.recordedAt+'; correction '+p.id:'Invoice payment',i.id,dollars(p.amountCents)]);
  }
 }
 for(const e of performance.expenses||[]){
  if(!month||e.date.slice(0,7)===month)rows.push([e.date,'Expense',e.category,e.id,dollars(-e.amountCents)]);
 }
 rows.sort((a,b)=>a[0].localeCompare(b[0]));
 return csv([['Date (payment dates UTC)','Type','Category','Record ID','Signed amount (USD)'],...rows]);
}
