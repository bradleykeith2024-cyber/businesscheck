import test from 'node:test';
import assert from 'node:assert/strict';
import {validFinancialPayload,linkedFinancialChange,paymentAuditEntries} from '../server-preparation/financial-validation.js';
import {summarizeFinances} from '../financial-summary.js';
import {financialTransactionsCSV} from '../financial-export.js';
import {monthlyFinancialTrends} from '../financial-trends.js';
const quote={id:'q1',customerId:'fictional-crm',customer:'Fictional client',status:'accepted',createdAt:'2026-10-01T00:00:00Z',items:[{description:'Example service',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000};
const invoice={...quote,id:'i1',quoteId:'q1',status:'issued',paidCents:5000,payments:[{id:'p1',amountCents:3000,recordedAt:'2026-10-20T12:00:00Z'},{id:'p2',amountCents:2000,recordedAt:'2026-11-01T12:00:00Z'}]};
const correction={id:'c1',paymentId:'p1',recordedAt:'2026-12-02T12:00:00.000Z'};
const doc=i=>({quotes:[quote],invoices:[i]});
const paid=doc(invoice), correctedInvoice={...invoice,paidCents:2000,paymentCorrections:[correction]},corrected=doc(correctedInvoice);
const now=Date.parse('2026-12-03T00:00:00Z');
test('full clerical correction is append-only and keeps original reporting month and audit timestamp',()=>{
 assert.equal(validFinancialPayload(corrected),true);
 assert.deepEqual(linkedFinancialChange(paid,corrected,now),[]);
 assert.deepEqual(correctedInvoice.payments,invoice.payments);
 assert.deepEqual(paymentAuditEntries(correctedInvoice).at(-1),{id:'c1',paymentId:'p1',recordedAt:correction.recordedAt,effectiveAt:invoice.payments[0].recordedAt,amountCents:-3000,kind:'correction'});
 assert.equal(summarizeFinances(corrected,{},'2026-10').received,0);
 assert.equal(summarizeFinances(corrected,{},'2026-11').received,2000);
 assert.equal(summarizeFinances(corrected,{},'2026-12').received,0);
 assert.equal(summarizeFinances(corrected,{}).outstanding,8000);
 assert.equal(monthlyFinancialTrends(corrected,{},'2026-12').at(-3).received,0);
 const csv=financialTransactionsCSV(corrected,{},'2026-10');
 assert.match(csv,/"2026-10-20","Payment","Invoice payment","i1","30"/);
 assert.match(csv,/"2026-10-20","Payment correction","Clerical correction of p1; recorded 2026-12-02T12:00:00.000Z; correction c1","i1","-30"/);
 assert.doesNotMatch(financialTransactionsCSV(corrected,{},'2026-12'),/Payment correction/);
});
test('corrections fail closed on duplicate targets, foreign IDs, rewrite, deletion, future date and incorrect balance',()=>{
 for(const changes of [
  {paidCents:0,paymentCorrections:[correction,{...correction,id:'c2'}]},
  {paymentCorrections:[{...correction,paymentId:'other'}]},
  {paymentCorrections:[{...correction,id:'p2'}]},
  {paymentCorrections:[{...correction,recordedAt:'2026-01-01T00:00:00.000Z'}]},
  {paymentCorrections:[{...correction,recordedAt:'invalid'}]},
  {paymentCorrections:[{...correction,amountCents:100}]},
  {paidCents:5000}
 ])assert.equal(validFinancialPayload(doc({...correctedInvoice,...changes})),false);
 assert.equal(linkedFinancialChange(corrected,paid,now),null);
 assert.equal(linkedFinancialChange(corrected,doc({...correctedInvoice,paymentCorrections:[{...correction,id:'c2'}]}),now),null);
 assert.equal(linkedFinancialChange(paid,corrected,Date.parse('2026-12-01T00:00:00Z')),null);
 assert.equal(linkedFinancialChange(paid,doc({...correctedInvoice,paidCents:0,paymentCorrections:[correction,{id:'c2',paymentId:'p2',recordedAt:correction.recordedAt}]}),now),null);
 assert.equal(linkedFinancialChange(paid,doc({...correctedInvoice,paidCents:2100,payments:[...invoice.payments,{id:'p3',amountCents:100,recordedAt:correction.recordedAt}]}),now),null);
 const legacyQuote={...quote};delete legacyQuote.customerId;
 const legacyInvoice={...correctedInvoice};delete legacyInvoice.customerId;
 assert.equal(validFinancialPayload({quotes:[legacyQuote],invoices:[legacyInvoice]}),false);
 assert.equal(validFinancialPayload({quotes:[{...quote,paymentCorrections:[]}]}),false);
});
test('a separately recorded replacement payment preserves all correction history',()=>{
 const next=doc({...correctedInvoice,paidCents:4500,payments:[...invoice.payments,{id:'p3',amountCents:2500,recordedAt:'2026-12-03T00:00:00Z'}]});
 assert.deepEqual(linkedFinancialChange(corrected,next,now),[]);
 assert.equal(summarizeFinances(next,{},'2026-12').received,2500);
 assert.equal(summarizeFinances(next,{}).outstanding,5500);
});
