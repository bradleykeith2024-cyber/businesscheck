import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeFinances} from '../financial-summary.js';

const invoice=(id,overrides={})=>({id,quoteId:'quote-'+id,customer:'Test customer',createdAt:'2026-11-01T12:00:00Z',items:[{description:'Service',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000,status:'issued',paidCents:0,payments:[],...overrides});
const expense=(id,date,amountCents,category='Fuel and transportation')=>({id,date,amountCents,category,description:'Test expense',createdAt:'2026-12-01T12:00:00Z'});

test('empty workspace has zero totals',()=>assert.deepEqual(summarizeFinances({},{}),{received:0,expenses:0,balance:0,outstanding:0,categories:{},month:''}));
test('monthly report uses payment date and expense date, not invoice date',()=>{
 const drafts={invoices:[invoice('a',{paidCents:6000,payments:[{amountCents:2000,recordedAt:'2026-11-30T12:00:00Z'},{amountCents:4000,recordedAt:'2026-12-01T12:00:00Z'}]}),invoice('b',{status:'draft'})]};
 const performance={expenses:[expense('a','2026-12-02',1000),expense('b','2026-12-03',500),expense('c','2026-11-30',900),expense('d','2026-12-04',750,'Materials and supplies')]};
 assert.deepEqual(summarizeFinances(drafts,performance,'2026-12'),{received:4000,expenses:2250,balance:1750,outstanding:4000,categories:{'Fuel and transportation':1500,'Materials and supplies':750},month:'2026-12'});
 assert.equal(summarizeFinances(drafts,performance).balance,2850);
});
test('negative cash balance is permitted',()=>assert.equal(summarizeFinances({},{expenses:[expense('a','2026-12-01',123)]}).balance,-123));
test('fully paid and draft invoices do not increase outstanding',()=>{
 const paid=invoice('paid',{paidCents:10000,payments:[{amountCents:10000,recordedAt:'2026-12-01T12:00:00Z'}]});
 assert.equal(summarizeFinances({invoices:[paid,invoice('draft',{status:'draft'})]},{}).outstanding,0);
});
test('invalid reporting month is rejected',()=>{for(const month of ['2026-00','2026-13','2026-1','December'])assert.throws(()=>summarizeFinances({},{},month),/Invalid month/);});
test('malformed expense and inconsistent payment totals are rejected',()=>{
 assert.throws(()=>summarizeFinances({},{expenses:[expense('a','2026-02-30',100)]}),/Invalid financial records/);
 assert.throws(()=>summarizeFinances({invoices:[invoice('a',{paidCents:100})]},{}),/Invalid financial records/);
});
test('invalid payment date is rejected',()=>assert.throws(()=>summarizeFinances({invoices:[invoice('a',{paidCents:100,payments:[{amountCents:100,recordedAt:'invalid'}]})]},{}),/Invalid payment date/));
test('unsafe aggregate outstanding is rejected',()=>{
 const amount=Number.MAX_SAFE_INTEGER;
 const large=id=>invoice(id,{items:[{description:'Large service',quantity:1,price:amount}],subtotal:amount,total:amount});
 assert.throws(()=>summarizeFinances({invoices:[large('a'),large('b')]},{}),/Financial total exceeds safe range/);
});
