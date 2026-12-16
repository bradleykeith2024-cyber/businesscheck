import test from 'node:test';
import assert from 'node:assert/strict';
import {documentTemplates,populateTemplate} from '../document-templates.js';
test('all seventeen templates generate editable text with unique identifiers',()=>{
 assert.equal(documentTemplates.length,17);
 assert.equal(new Set(documentTemplates.map(t=>t.id)).size,documentTemplates.length);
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

test('industry agreements retain explicit review prompts and core service fields',()=>{
 for(const id of ['lawn','cleaning-home','cleaning-commercial','remodel','handyman','painting','pressure','hvac','property']){
  const draft=populateTemplate(id,{business:'Example Co.',customer:'Example Customer',scope:'Agreed work',schedule:'Weekly',payment:'Agreed price'});
  for(const expected of ['DRAFT','Example Co.','Example Customer','Agreed work','Weekly','Agreed price','qualified professional','Business representative:'])assert.ok(draft.includes(expected),id+' missing '+expected);
 }
});
