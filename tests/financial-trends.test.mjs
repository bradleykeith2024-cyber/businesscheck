import test from 'node:test';
import assert from 'node:assert/strict';
import {monthlyFinancialTrends} from '../financial-trends.js';
const expense=(id,date,amountCents)=>({id,date,amountCents,category:'Other',description:'Test',createdAt:date+'T12:00:00Z'});
const invoice={id:'a',quoteId:'q',customer:'Test',createdAt:'2026-09-01T12:00:00Z',items:[{description:'Service',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000,status:'issued',paidCents:6000,payments:[{amountCents:2000,recordedAt:'2026-12-31T23:59:59Z'},{amountCents:4000,recordedAt:'2027-01-01T00:00:00Z'}]};
test('six chronological months include missing months and cross year boundaries',()=>{
 const rows=monthlyFinancialTrends({}, {}, '2027-02');
 assert.deepEqual(rows.map(r=>r.month),['2026-09','2026-10','2026-11','2026-12','2027-01','2027-02']);
 assert.ok(rows.every(r=>r.received===0&&r.expenses===0&&r.balance===0));
});
test('monthly cash movements use transaction dates and preserve negative cash flow',()=>{
 const rows=monthlyFinancialTrends({invoices:[invoice]},{expenses:[expense('x','2026-12-12',3000),expense('y','2027-01-02',500)]},'2027-02');
 assert.deepEqual(rows[3],{month:'2026-12',received:2000,expenses:3000,balance:-1000});
 assert.deepEqual(rows[4],{month:'2027-01',received:4000,expenses:500,balance:3500});
});
test('invalid periods and records fail closed',()=>{
 for(const value of ['',null,'2026-13','0001-01'])assert.throws(()=>monthlyFinancialTrends({}, {},value));
 assert.throws(()=>monthlyFinancialTrends({}, {expenses:[expense('x','2026-02-30',100)]},'2026-12'),/Invalid financial records/);
});
