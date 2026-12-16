import test from 'node:test';
import assert from 'node:assert/strict';
import {seoMetadata,campaignLink} from '../website-visibility.js';
test('creates accurate escaped service-page metadata',()=>{
 const r=seoMetadata({business:'A & B',service:'Lawn care',area:'Somerset',description:'Ask about "weekly" mowing.'});
 assert.equal(r.title,'Lawn care in Somerset | A & B');
 assert.ok(r.html.includes('A &amp; B'));
 assert.ok(r.html.includes('&quot;weekly&quot;'));
 assert.throws(()=>seoMetadata({business:'',service:'Lawn care',area:'',description:'Service'}));
});
test('campaign tags preserve destination parameters and fragment',()=>{
 const link=new URL(campaignLink({url:'https://example.test/quote?ref=1&utm_source=old&utm_term=old#form',source:'Facebook',medium:'social',campaign:'Spring cleanup & mowing'}));
 assert.equal(link.searchParams.get('ref'),'1');
 assert.equal(link.searchParams.get('utm_source'),'Facebook');
 assert.equal(link.searchParams.get('utm_campaign'),'Spring cleanup & mowing');
 assert.equal(link.searchParams.has('utm_term'),false);
 assert.equal(link.hash,'#form');
});
test('refuses non-HTTPS URLs, credentials and missing campaign information',()=>{
 const base={source:'email',medium:'email',campaign:'spring'};
 for(const url of ['javascript:alert(1)','http://example.test','https://user:pass@example.test'])assert.throws(()=>campaignLink({...base,url}));
 assert.throws(()=>campaignLink({...base,url:'https://example.test',source:''}));
});
