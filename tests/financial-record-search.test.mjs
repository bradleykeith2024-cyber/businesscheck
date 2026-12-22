import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchesFinancialRecord} from '../quote-builder.js';

const quote={id:'a1b2c3',customer:'Fictional Lawn Client',items:[{description:'Mowing and trimming'},{description:'Hedge cleanup'}],status:'sent'};
const invoice={...quote,id:'d4e5f6',status:'issued'};

test('matches saved quote references, names and service descriptions without case sensitivity',()=>{
 assert.ok(matchesFinancialRecord(quote,'quote','  LAWN   trimming '));
 assert.ok(matchesFinancialRecord(quote,'quote','q-A1B2C3'));
 assert.ok(matchesFinancialRecord(quote,'quote','hedge cleanup'));
 assert.ok(matchesFinancialRecord(quote,'quote',''));
 assert.equal(matchesFinancialRecord(quote,'quote','unrelated'),false);
 assert.equal(matchesFinancialRecord(quote,'quote','lawn unrelated'),false);
});
test('combines text and recorded status, including existing quotes without a status',()=>{
 assert.ok(matchesFinancialRecord(quote,'quote','lawn','sent'));
 assert.equal(matchesFinancialRecord(quote,'quote','lawn','accepted'),false);
 assert.equal(matchesFinancialRecord(quote,'quote','snow','sent'),false);
 assert.ok(matchesFinancialRecord({...quote,status:undefined},'quote','','draft'));
 assert.ok(matchesFinancialRecord(invoice,'invoice',' inv-D4e5F6 ','issued'));
 assert.equal(matchesFinancialRecord(invoice,'invoice','lawn','draft'),false);
 assert.equal(matchesFinancialRecord(invoice,'invoice','q-d4e5f6'),false);
});
