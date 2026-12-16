import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewDocument} from '../document-review.js';
test('review flags unresolved prompts with line numbers, not completed checkboxes',()=>{
 const result=reviewDocument('SERVICE AGREEMENT — DRAFT\nCustomer: {{customer}}\nPayment: [Specify terms.]\n[ ] Inspect site\n[x] Confirm access\nSignature: __________');
 assert.deepEqual(result.prompts,[{line:2,text:'customer'},{line:3,text:'Specify terms.'}]);
 assert.deepEqual(result.signatureLines,[6]);assert.deepEqual(result.checklistLines,[4]);assert.equal(result.containsDraftLabel,true);
});
test('empty and completed text handled without implying legal validity',()=>{
 assert.equal(reviewDocument(' ').empty,true);
 assert.deepEqual(reviewDocument('Customer: Alice\nPrice: $50').prompts,[]);
 assert.throws(()=>reviewDocument(null));assert.throws(()=>reviewDocument('x'.repeat(16001)));
});
