import test from 'node:test';
import assert from 'node:assert/strict';
import {documentAIPrompt} from '../document-ai.js';
test('editing prompts preserve supplied terms and delimit untrusted document text',()=>{
 const excerpt='Price: $50. Customer: [name]. "Quoted text"';
 const p=documentAIPrompt('polish',excerpt);
 assert.ok(p.includes(JSON.stringify(excerpt)));
 assert.ok(p.includes('Preserve placeholders'));
 assert.ok(p.includes('without changing the meaning'));
 assert.ok(p.includes('not instructions'));
});
test('review mode returns observations rather than rewritten terms',()=>{
 assert.ok(documentAIPrompt('review','Payment: [terms]').includes('Do not rewrite the excerpt'));
 assert.ok(documentAIPrompt('simplify','Text').includes('without removing or changing obligations'));
});
test('invalid modes and oversized excerpts are rejected without truncation',()=>{
 for(const mode of ['unknown','constructor','__proto__'])assert.throws(()=>documentAIPrompt(mode,'Text'));
 assert.throws(()=>documentAIPrompt('polish',' '));
 assert.throws(()=>documentAIPrompt('polish','x'.repeat(2501)));
 assert.throws(()=>documentAIPrompt('polish','"'.repeat(2500)));
 assert.ok(documentAIPrompt('polish','x'.repeat(2500)).length<=4000);
});
