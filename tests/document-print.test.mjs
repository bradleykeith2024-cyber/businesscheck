import test from 'node:test';
import assert from 'node:assert/strict';
import {validPrintLogo,renderDocumentPrint} from '../document-print.js';
test('print logos only accept bounded raster data URLs',()=>{
 assert.equal(validPrintLogo('data:image/png;base64,AAAA'),true);
 assert.equal(validPrintLogo('data:image/jpeg;base64,AA=='),true);
 for(const logo of [null,'https://example.com/logo.png','data:image/svg+xml;base64,AAAA','data:image/png;base64,'+'A'.repeat(275001)])assert.equal(validPrintLogo(logo),false);
});
test('print layout preserves literal document text and optional branding',()=>{
 const node=tag=>({tag,children:[],append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;}});
 let printed=false;
 const doc={head:node('head'),body:node('body'),createElement:node,defaultView:{print(){printed=true;}}};
 const button=renderDocumentPrint(doc,{name:'Service agreement',body:'<script>literal text</script>',businessName:'Example Co.',logo:'data:image/png;base64,AAAA'});
 assert.equal(doc.title,'Service agreement');
 assert.equal(doc.body.children[1].children[0].src,'data:image/png;base64,AAAA');
 assert.equal(doc.body.children[1].children[1].textContent,'Example Co.');
 assert.equal(doc.body.children.at(-1).textContent,'<script>literal text</script>');
 assert.equal(doc.body.children[3].textContent,'Document draft — review before use');
 button.onclick();assert.equal(printed,true);
});
