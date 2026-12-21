import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateSampleQuote as quote} from '../pilot-preview.js';

const sample={hours:'3',rate:'30',materials:'15',price:'150'};
test('fictional cleaning quote and an extra crew-hour',()=>{
 assert.deepEqual(quote(sample),{labor:9000,cost:10500,remaining:4500});
 assert.deepEqual(quote({...sample,hours:'4'}),{labor:12000,cost:13500,remaining:1500});
});
test('fractional hours round the labor amount once to cents',()=>{
 assert.deepEqual(quote({hours:'1.25',rate:'23.99',materials:'5.01',price:'50'}),{labor:2999,cost:3500,remaining:1500});
});
test('loss, break-even and zero amounts are represented without clamping',()=>{
 assert.equal(quote({...sample,price:'90'}).remaining,-1500);
 assert.equal(quote({...sample,price:'105'}).remaining,0);
 assert.deepEqual(quote({hours:'0',rate:'0',materials:'0',price:'0'}),{labor:0,cost:0,remaining:0});
});
test('invalid or missing inputs fail closed instead of retaining a misleading result',()=>{
 for(const value of ['', '-1','1e2','1.234','Infinity','NaN',' 2','1000.01',null,3])assert.equal(quote({...sample,hours:value}),null);
 assert.equal(quote({...sample,rate:'10000.01'}),null);
 assert.equal(quote({...sample,materials:'1000000.01'}),null);
 assert.equal(quote({...sample,price:'1000000.01'}),null);
 assert.equal(quote(),null);
 assert.equal(quote(null),null);
});
test('maximum supported values remain exact safe integer cents',()=>{
 assert.deepEqual(quote({hours:'1000',rate:'10000',materials:'1000000',price:'1000000'}),{labor:1000000000,cost:1100000000,remaining:-1000000000});
});
