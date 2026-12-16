import test from 'node:test';
import assert from 'node:assert/strict';
import {financialSummaryCSV,financialTransactionsCSV} from '../financial-export.js';
const invoice={id:'=1+1',quoteId:'q1',customer:'Test',createdAt:'2026-11-01T12:00:00Z',items:[{description:'Service',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000,status:'issued',paidCents:5000,payments:[{amountCents:1000,recordedAt:'2026-11-30T12:00:00Z'},{amountCents:4000,recordedAt:'2026-12-01T12:00:00Z'}]};
const expense={id:'expense"one',date:'2026-12-02',category:'Fuel and transportation',amountCents:1250,description:'Fuel',createdAt:'2026-12-02T12:00:00Z'};
test('summary export reflects selected month and all-time outstanding',()=>{
 const csv=financialSummaryCSV({invoices:[invoice]},{expenses:[expense]},'2026-12');
 assert.ok(csv.includes('"2026-12","Recorded payments","40"'));
 assert.ok(csv.includes('"2026-12","Recorded expenses","12.5"'));
 assert.ok(csv.includes('"2026-12","Net recorded cash flow","27.5"'));
 assert.ok(csv.includes('"All time","Outstanding invoices","50"'));
});
test('transaction export filters dates and escapes spreadsheet formulas and quotes',()=>{
 const csv=financialTransactionsCSV({invoices:[invoice]},{expenses:[expense]},'2026-12');
 assert.ok(csv.includes('"2026-12-01","Payment","Invoice payment","\'=1+1","40"'));
 assert.ok(csv.includes('"2026-12-02","Expense","Fuel and transportation","expense""one","-12.5"'));
 assert.ok(!csv.includes('2026-11-30'));
});
test('empty and invalid inputs are handled',()=>{
 assert.equal(financialTransactionsCSV({},{}).split('\r\n').length,2);
 assert.throws(()=>financialSummaryCSV({}, {}, '2026-13'),/Invalid month/);
});
