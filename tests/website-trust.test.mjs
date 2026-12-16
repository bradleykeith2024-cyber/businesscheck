import test from 'node:test';
import assert from 'node:assert/strict';
import {trustContent,buildTrustEmbed} from '../website-trust.js';
const data={heading:'Why choose us',confirmed:true,items:[{kind:'credentials',title:'Insurance',body:'Ask about our coverage.',url:'https://example.test/details'},{kind:'testimonial',title:'Authorized customer',body:'Great work & friendly service.'}],reviewUrl:'https://example.test/reviews'};
test('generates only provided statements and links, without fabricated ratings',()=>{
 const html=buildTrustEmbed(data);
 assert.ok(html.includes('Great work &amp; friendly service.'));
 assert.ok(html.includes('<blockquote'));
 assert.ok(html.includes('https://example.test/reviews'));
 assert.ok(!html.includes('verified'));
 assert.equal(trustContent(data).items.length,2);
 assert.throws(()=>trustContent({...data,confirmed:false}));
 assert.throws(()=>trustContent({...data,items:[],reviewUrl:''}));
});
test('escapes untrusted content and refuses unsafe links and categories',()=>{
 const html=buildTrustEmbed({...data,heading:'<script>alert(1)</script>'});
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
 for(const reviewUrl of ['javascript:alert(1)','http://example.test','https://user:pass@example.test'])assert.throws(()=>trustContent({...data,reviewUrl}));
 assert.throws(()=>trustContent({...data,items:[{kind:'constructor',title:'Fake',body:'Fake'}]}));
 assert.throws(()=>trustContent({...data,items:Array(9).fill(data.items[0])}));
});
