import {validFinancialPayload,validExpensePayload,paymentAuditEntries} from './server-preparation/financial-validation.js';
export function summarizeFinances(drafts,performance,month=''){
 if(!validFinancialPayload(drafts)||!validExpensePayload(performance))throw Error('Invalid financial records');
 if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('Invalid month');
 let received=0,expenses=0,outstanding=0;const categories={};
 const add=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('Financial total exceeds safe range');return n;};
 for(const i of drafts.invoices||[]){if(i.status!=='issued')continue;outstanding=add(outstanding,i.total-i.paidCents);for(const p of paymentAuditEntries(i)){const d=new Date(p.effectiveAt);if(!Number.isFinite(d.getTime()))throw Error('Invalid payment date');if(!month||d.toISOString().slice(0,7)===month)received=add(received,p.amountCents);}}
 for(const e of performance.expenses||[]){if(month&&e.date.slice(0,7)!==month)continue;expenses=add(expenses,e.amountCents);categories[e.category]=add(categories[e.category]||0,e.amountCents);}
 return {received,expenses,balance:add(received,-expenses),outstanding,categories,month};
}
