import test from 'node:test';
import assert from 'node:assert/strict';
import {validFinancialPayload,linkedFinancialChange,linkedCustomersExist} from '../server-preparation/financial-validation.js';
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
