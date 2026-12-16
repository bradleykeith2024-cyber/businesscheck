import test from 'node:test';
import assert from 'node:assert/strict';
import {validFinancialRecord} from '../quote-builder.js';
const record=()=>({id:'test-id',customer:'Example',createdAt:'2026-12-16T00:00:00Z',items:[{description:'Service',quantity:2.5,price:1000}],subtotal:2500,taxCents:150,total:2650});
test('valid quote and partial payment',()=>{assert.equal(validFinancialRecord(record()),true);assert.equal(validFinancialRecord({...record(),paidCents:1000,payments:[{amountCents:1000,recordedAt:'2026-12-16T00:00:00Z'}]}),true)});
test('reject inconsistent totals',()=>{for(const patch of [{subtotal:2499},{total:2651},{taxCents:-1}])assert.equal(validFinancialRecord({...record(),...patch}),false)});
test('reject invalid quantities and prices',()=>{for(const patch of [{quantity:0},{quantity:Infinity},{price:-1},{price:1.5}]){const q=record();Object.assign(q.items[0],patch);assert.equal(validFinancialRecord(q),false)}});
test('reject invalid payment amounts',()=>{for(const paidCents of [-1,2651,0.5,NaN])assert.equal(validFinancialRecord({...record(),paidCents}),false)});
test('reject malformed stored records',()=>{for(const q of [null,{}, {...record(),id:''},{...record(),createdAt:'invalid'},{...record(),items:[]},{...record(),payments:[null]}])assert.equal(validFinancialRecord(q),false)});
