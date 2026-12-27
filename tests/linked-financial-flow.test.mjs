import test from 'node:test';
import assert from 'node:assert/strict';
import {validFinancialPayload,linkedFinancialChange,linkedCustomersExist} from '../server-preparation/financial-validation.js';
import {jobDraftFromAcceptedQuote,financialFollowupDraft} from '../quote-builder.js';
import {financialTransactionsCSV} from '../financial-export.js';
import {summarizeFinances} from '../financial-summary.js';
const quote={id:'q1',customerId:'crm-customer-1',customer:'Fictional Client',status:'draft',createdAt:'2026-12-26T10:00:00Z',items:[{description:'Example service',quantity:2,price:4500}],subtotal:9000,taxCents:0,total:9000};
const draft={quotes:[quote]},accepted={quotes:[{...quote,status:'accepted'}]};
const invoice={...quote,id:'i1',quoteId:quote.id,status:'draft',paidCents:0};
const invoiced={...accepted,invoices:[invoice]},issued={...accepted,invoices:[{...invoice,status:'issued'}]};
const paid={...accepted,invoices:[{...issued.invoices[0],paidCents:3000,payments:[{id:'p1',amountCents:3000,recordedAt:quote.createdAt}]}]};
test('linked quote, acceptance, single invoice, issuance, and manual payment preserve reporting evidence',()=>{
 const links=linkedFinancialChange({},draft);
 assert.deepEqual(links,[{id:quote.customerId,name:quote.customer}]);
 assert.equal(linkedCustomersExist(links,{records:[{id:quote.customerId,name:quote.customer}]}),true);
 for(const records of [[],[{id:'other',name:quote.customer}],[{id:quote.customerId,name:'Different'}],[{id:quote.customerId,name:quote.customer},{id:quote.customerId,name:quote.customer}]])
  assert.equal(linkedCustomersExist(links,{records}),false);
 for(const [prev,next] of [[draft,accepted],[accepted,invoiced],[invoiced,issued],[issued,paid]])assert.deepEqual(linkedFinancialChange(prev,next),[]);
 assert.deepEqual(summarizeFinances(paid,{},'2026-12'),{received:3000,expenses:0,balance:3000,outstanding:6000,categories:{},month:'2026-12'});
 assert.equal(validFinancialPayload(paid),true);
});
test('linked workflow fails closed on duplicate invoice, relink, undeclared acceptance, payment rewrite or premature payment',()=>{
 for(const [prev,next] of [
  [{},accepted],[draft,invoiced],[accepted,{...invoiced,invoices:[{...invoice,customerId:'foreign'}]}],
  [accepted,{...invoiced,invoices:[invoice,{...invoice,id:'duplicate'}]}],
  [draft,{quotes:[{...quote,customerId:'changed'}]}],[draft,{quotes:[]}],[draft,{quotes:[{...quote,total:8999}]}],
  [invoiced,paid],[issued,invoiced],[paid,issued],[paid,{...paid,invoices:[{...paid.invoices[0],payments:[{id:'p2',amountCents:3000,recordedAt:quote.createdAt}]}]}],
  [issued,{...paid,invoices:[{...paid.invoices[0],payments:[{id:'p1',amountCents:3000,recordedAt:'not-a-date'}]}]}],
  [issued,{...paid,invoices:[{...paid.invoices[0],paidCents:6000,payments:[...paid.invoices[0].payments,...paid.invoices[0].payments]}]}]
 ])assert.equal(linkedFinancialChange(prev,next),null);
 assert.equal(validFinancialPayload({quotes:[{...quote,customerId:'other@example.test'}]}),false);
 const legacy={...quote};delete legacy.customerId;
 assert.deepEqual(linkedFinancialChange({quotes:[legacy]},{quotes:[legacy]}),[]);
});

test('linked payments reject impossible dates before monthly reporting',()=>{
 for(const date of ['2027-02-30T00:00:00Z','2027-02-29','2028-04-31T23:00:00-04:00','2028-02-29T24:00:00Z']){
  const next=structuredClone(paid);
  next.invoices[0].payments[0].recordedAt=date;
  assert.equal(linkedFinancialChange(issued,next),null);
  assert.throws(()=>summarizeFinances(next,{},'2027-03'),/Invalid financial/);
 }
 const leap=structuredClone(paid);
 leap.invoices[0].payments[0].recordedAt='2028-02-29T23:30:00.000-05:00';
 assert.deepEqual(linkedFinancialChange(issued,leap),[]);
 assert.equal(summarizeFinances(leap,{},'2028-03').received,3000);
});
test('linked records retain their own creation dates across edits',()=>{
 const invalid=structuredClone(draft);
 invalid.quotes[0].createdAt='2027-02-29T00:00:00Z';
 assert.equal(linkedFinancialChange({},invalid),null);
 const later=structuredClone(invoiced);
 later.invoices[0].createdAt='2026-12-27T00:00:00.000Z';
 assert.deepEqual(linkedFinancialChange(accepted,later),[]);
 for(const key of ['quotes','invoices']){
  const changed=structuredClone(paid);
  changed[key][0].createdAt='2027-01-01T00:00:00Z';
  assert.equal(linkedFinancialChange(paid,changed),null);
 }
});

test('issued linked invoice with no payment history can be voided and separately replaced',()=>{
 const when='2026-12-26T12:00:00.000Z',now=Date.parse(when);
 const voidInvoice={...issued.invoices[0],status:'void',voidedAt:when};
 const voided={...accepted,invoices:[voidInvoice]};
 assert.deepEqual(linkedFinancialChange(issued,voided,now),[]);
 assert.equal(summarizeFinances(voided,{}).outstanding,0);
 assert.equal(summarizeFinances(voided,{}).received,0);
 assert.match(financialTransactionsCSV(voided,{},'2026-12'),/"Invoice void".*"i1","0"/);
 const replacement={...invoice,id:'i2',createdAt:when};
 const replaced={...accepted,invoices:[voidInvoice,replacement]};
 assert.deepEqual(linkedFinancialChange(voided,replaced,now),[]);
 assert.equal(summarizeFinances(replaced,{}).outstanding,0);
 const newIssued={...accepted,invoices:[voidInvoice,{...replacement,status:'issued'}]};
 assert.deepEqual(linkedFinancialChange(replaced,newIssued,now),[]);
 assert.equal(summarizeFinances(newIssued,{}).outstanding,9000);
 assert.equal(linkedFinancialChange(issued,replaced,now),null);
 assert.equal(linkedFinancialChange(newIssued,{...newIssued,invoices:[...newIssued.invoices,{...replacement,id:'i3'}]},now),null);
 for(const bad of [
  {...voidInvoice,voidedAt:'2026-02-30T00:00:00.000Z'},
  {...voidInvoice,voidedAt:'2026-12-26T09:59:00.000Z'},
  {...voidInvoice,voidedAt:'2026-12-26T12:01:00.000Z'},
  {...voidInvoice,dueDate:'2027-01-01'}
 ])assert.equal(linkedFinancialChange(issued,{...voided,invoices:[bad]},now),null);
 for(const bad of [{...voidInvoice,voidedAt:'2026-12-26T12:01:00.000Z'},issued.invoices[0]])
  assert.equal(linkedFinancialChange(voided,{...voided,invoices:[bad]},now),null);
 assert.equal(linkedFinancialChange(voided,{...accepted,invoices:[]},now),null);
 assert.equal(linkedFinancialChange(invoiced,voided,now),null);
 assert.equal(linkedFinancialChange(paid,voided,now),null);
 const corrected={...paid,invoices:[{...paid.invoices[0],paidCents:0,paymentCorrections:[{id:'c1',paymentId:'p1',recordedAt:when}]}]};
 assert.equal(linkedFinancialChange(paid,corrected,now)?.length,0);
 assert.equal(linkedFinancialChange(corrected,voided,now),null);
 const unlinked={...voidInvoice};delete unlinked.customerId;
 assert.equal(validFinancialPayload({...voided,invoices:[unlinked]}),false);
});

test('accepted quote prepares only an editable service title for scheduling',()=>{
 const q=accepted.quotes[0];
 assert.deepEqual(jobDraftFromAcceptedQuote(q),{title:'Example service'});
 assert.equal(jobDraftFromAcceptedQuote(quote),null);
 assert.equal(jobDraftFromAcceptedQuote({...q,total:0}),null);
 assert.equal(jobDraftFromAcceptedQuote({...q,items:[{...q.items[0],description:'   '}]}),null);
 const extra={...q,items:[{description:'  Lawn\n service  ',quantity:1,price:4000},{description:'PRIVATE_SECOND_ITEM',quantity:1,price:5000}]};
 assert.deepEqual(jobDraftFromAcceptedQuote(extra),{title:'Lawn service (+ 1 more line items)'});
 const long={...q,items:[{...q.items[0],description:'🌱'.repeat(300)}]};
 const result=jobDraftFromAcceptedQuote(long);
 assert.ok(result.title.length<=160);
 assert.equal(result.title,'🌱'.repeat(80));
 assert.doesNotMatch(JSON.stringify(result),/Fictional Client|crm-customer-1|9000|customerId/);
});

test('private financial follow-up drafts use saved status and net balance, never a recipient or payment link',()=>{
 const sent={...quote,status:'sent'},q=accepted.quotes[0],i=paid.invoices[0];
 assert.match(financialFollowupDraft(sent,'quote'),/Hi Fictional Client,.*follow up on quote Q-Q1/s);
 assert.match(financialFollowupDraft(q,'quote'),/Thank you for confirming quote Q-Q1/);
 assert.doesNotMatch(financialFollowupDraft(q,'quote'),/\$90\.00|crm-customer-1/);
 assert.equal(financialFollowupDraft(quote,'quote'),null);
 assert.equal(financialFollowupDraft({...sent,status:'declined'},'quote'),null);
 const draft=financialFollowupDraft(i,'invoice');
 assert.match(draft,/remaining balance of \$60\.00 on invoice INV-I1/);
 assert.match(draft,/If you have already paid/);
 assert.doesNotMatch(draft,/https?:|crm-customer-1|p1|private@/);
 assert.equal(financialFollowupDraft({...i,paidCents:9000,payments:[{id:'p1',amountCents:9000,recordedAt:quote.createdAt}]},'invoice'),null);
 assert.equal(financialFollowupDraft({...i,status:'void',paidCents:0,payments:[]},'invoice'),null);
 assert.equal(financialFollowupDraft(invoice,'invoice'),null);
 assert.equal(financialFollowupDraft({...i,paidCents:1000},'invoice'),null);
 const corrected={...i,paidCents:0,paymentCorrections:[{id:'c1',paymentId:'p1',recordedAt:quote.createdAt}]};
 assert.match(financialFollowupDraft(corrected,'invoice'),/\$90\.00/);
 assert.equal(financialFollowupDraft({...i,id:'invalid\nreference'},'invoice'),null);
});

test('new linked manual payments reject future timestamps and batches for an invoice',()=>{
 const now=Date.parse('2026-12-26T12:00:00Z');
 const future=structuredClone(paid);
 future.invoices[0].payments[0].recordedAt='2026-12-26T12:00:00.001Z';
 assert.equal(linkedFinancialChange(issued,future,now),null);
 const batch=structuredClone(paid);
 batch.invoices[0].payments.push({id:'p2',amountCents:1000,recordedAt:quote.createdAt});
 batch.invoices[0].paidCents=4000;
 assert.equal(linkedFinancialChange(issued,batch,now),null);
 const boundary=structuredClone(paid);
 boundary.invoices[0].payments[0].recordedAt=new Date(now).toISOString();
 assert.deepEqual(linkedFinancialChange(issued,boundary,now),[]);
 const second=structuredClone(boundary);
 second.invoices[0].payments.push({id:'p2',amountCents:1000,recordedAt:new Date(now).toISOString()});
 second.invoices[0].paidCents=4000;
 assert.deepEqual(linkedFinancialChange(boundary,second,now),[]);
 assert.equal(summarizeFinances(second,{},'2026-12').received,4000);
});

test('linked calendar metadata rejects impossible dates and immutable issuance rewrites',()=>{
 const now=Date.parse('2026-12-27T12:00:00.000Z');
 for(const value of ['2027-02-29','2026-11-31','2026-12-30T00:00:00Z',42]){
  assert.equal(linkedFinancialChange({}, {quotes:[{...quote,validThrough:value}]},now),null);
  assert.equal(linkedFinancialChange(invoiced,{...issued,invoices:[{...issued.invoices[0],dueDate:value}]},now),null);
 }
 assert.equal(linkedFinancialChange(draft,{quotes:[{...quote,status:'unknown'}]},now),null);
 assert.ok(linkedFinancialChange({}, {quotes:[{...quote,validThrough:'2028-02-29'}]},now));
 const dated={...issued,invoices:[{...issued.invoices[0],dueDate:'2028-02-29',issuedAt:'2026-12-27T11:00:00.000Z'}]};
 assert.deepEqual(linkedFinancialChange(invoiced,dated,now),[]);
 for(const issuedAt of ['2026-12-27T12:00:00.001Z','2026-12-25T00:00:00Z','2026-02-30T00:00:00Z']){
  assert.equal(linkedFinancialChange(invoiced,{...issued,invoices:[{...issued.invoices[0],issuedAt}]},now),null);
 }
 assert.equal(linkedFinancialChange(accepted,{...invoiced,invoices:[{...invoice,issuedAt:'2026-12-27T11:00:00.000Z'}]},now),null);
 for(const issuedAt of [null,'2026-12-27T11:30:00.000Z'])assert.equal(linkedFinancialChange(dated,{...dated,invoices:[{...dated.invoices[0],issuedAt}]},now),null);
 const cleared={...dated,invoices:[{...dated.invoices[0],dueDate:null}]};
 assert.deepEqual(linkedFinancialChange(dated,cleared,now),[]);
 const legacy={...issued,invoices:[{...issued.invoices[0],dueDate:'invalid-import'}]};
 assert.deepEqual(linkedFinancialChange(legacy,legacy,now),[]);
});
