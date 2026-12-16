import test from 'node:test';
import assert from 'node:assert/strict';
import {documentTemplates,populateTemplate} from '../document-templates.js';
test('all eight templates generate editable text with unique identifiers',()=>{
 assert.equal(documentTemplates.length,8);
 assert.equal(new Set(documentTemplates.map(t=>t.id)).size,8);
 for(const t of documentTemplates){
  const draft=populateTemplate(t.id,{business:'Example Service Co.'});
  assert.ok(draft.includes('Example Service Co.'));
  assert.ok(!draft.includes('{{'));
 }
});
test('missing values remain visible and supplied values stay literal',()=>{
 const draft=populateTemplate('service',{business:'$& Services',customer:'Jane Doe'});
 assert.ok(draft.includes('$& Services'));
 assert.ok(draft.includes('Jane Doe'));
 assert.ok(draft.includes('[scope]'));
 assert.throws(()=>populateTemplate('unknown'));
});
