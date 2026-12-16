import test from 'node:test';
import assert from 'node:assert/strict';
import {galleryContent,buildGalleryEmbed} from '../website-project-gallery.js';
const project={title:'Patio cleaning',description:'Surface cleaning & rinse',beforeUrl:'https://example.test/before.jpg',afterUrl:'https://example.test/after.jpg',beforeAlt:'Patio before cleaning',afterAlt:'Patio after cleaning'};
const data={heading:'Our work',confirmed:true,projects:[project]};
test('gallery renders responsive labeled photo pairs with accessible descriptions',()=>{
 const html=buildGalleryEmbed(data);
 assert.ok(html.includes('Surface cleaning &amp; rinse'));
 assert.ok(html.includes('alt="Patio before cleaning"'));
 assert.ok(html.includes('<figcaption>Before</figcaption>'));
 assert.ok(html.includes('<figcaption>After</figcaption>'));
 assert.ok(html.includes('referrerpolicy="no-referrer"'));
 assert.equal(galleryContent(data).projects.length,1);
});
test('requires publication consent and rejects unsafe URLs and absent descriptions',()=>{
 assert.throws(()=>galleryContent({...data,confirmed:false}));
 assert.throws(()=>galleryContent({...data,projects:[]}));
 assert.throws(()=>galleryContent({...data,projects:Array(7).fill(project)}));
 for(const beforeUrl of ['javascript:alert(1)','http://example.test/photo','https://user:pass@example.test/photo','data:image/png;base64,AAAA'])assert.throws(()=>galleryContent({...data,projects:[{...project,beforeUrl}]}));
 assert.throws(()=>galleryContent({...data,projects:[{...project,afterAlt:' '}]}));
});
test('escapes project text without injecting executable markup',()=>{
 const html=buildGalleryEmbed({...data,projects:[{...project,title:'<script>alert(1)</script>',beforeAlt:'" onerror="alert(1)'}]});
 assert.ok(html.includes('&lt;script&gt;'));
 assert.ok(html.includes('&quot; onerror=&quot;alert(1)'));
 assert.ok(!html.includes('<script>'));
});
