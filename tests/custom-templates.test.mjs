import test from 'node:test';
import assert from 'node:assert/strict';
import {validContractPayload,validCustomTemplates} from '../server-preparation/contract-validation.js';
import {populateTemplateBody} from '../document-templates.js';
const template={id:'custom-test',name:'Reusable agreement',body:'Business: {{business}}\nCustomer: {{customer}}'};
const record={id:'record-1',name:'Saved agreement',templateId:'custom',body:'Prior completed draft',updatedAt:1};
test('custom templates and generated drafts can coexist independently',()=>{
 assert.equal(validContractPayload({documents:[record],templates:[template]}),true);
 assert.equal(validContractPayload({documents:[record],templates:[]}),true);
 assert.equal(validContractPayload({documents:[record]}),true);
 assert.equal(populateTemplateBody(template.body,{business:'$& Services'}),'Business: $& Services\nCustomer: [customer]');
});
test('reject invalid and duplicate reusable templates and limits',()=>{
 assert.equal(validCustomTemplates([template,template]),false);
 assert.equal(validCustomTemplates([{...template,id:'service'}]),false);
 assert.equal(validCustomTemplates([{...template,body:' '}]),false);
 assert.equal(validCustomTemplates(Array.from({length:21},(_,i)=>({...template,id:'custom-'+i}))),false);
 assert.equal(validContractPayload({documents:[],templates:null}),false);
});
