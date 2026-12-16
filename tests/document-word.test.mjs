import test from 'node:test';
import assert from 'node:assert/strict';
import {createWordDocument,crc32,escapeXml,wordFilename} from '../document-word.js';
const decoder=new TextDecoder();
function inspect(bytes){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),files=new Map();
 let p=0;
 while(view.getUint32(p,true)===0x04034b50){
  const size=view.getUint32(p+18,true),nameLength=view.getUint16(p+26,true),extra=view.getUint16(p+28,true);
  assert.equal(view.getUint16(p+8,true),0);
  const name=decoder.decode(bytes.slice(p+30,p+30+nameLength)),start=p+30+nameLength+extra,data=bytes.slice(start,start+size);
  assert.equal(crc32(data),view.getUint32(p+14,true));files.set(name,{data:decoder.decode(data),offset:p});p=start+size;
 }
 const centralStart=p;
 for(let i=0;i<files.size;i++){
  assert.equal(view.getUint32(p,true),0x02014b50);
  const n=view.getUint16(p+28,true),e=view.getUint16(p+30,true),c=view.getUint16(p+32,true),name=decoder.decode(bytes.slice(p+46,p+46+n));
  assert.equal(view.getUint32(p+42,true),files.get(name).offset);p+=46+n+e+c;
 }
 assert.equal(view.getUint32(p,true),0x06054b50);assert.equal(view.getUint16(p+10,true),files.size);assert.equal(view.getUint32(p+16,true),centralStart);assert.equal(p+22,bytes.length);
 return files;
}
test('creates valid stored ZIP with required OOXML parts and literal text',()=>{
 const files=inspect(createWordDocument({name:'Service & repair',businessName:'Example Co.',body:'Line 1\n<script>Literal</script>\nPrice: $120 — café'}));
 assert.equal(files.size,3);assert.ok(files.has('[Content_Types].xml'));assert.ok(files.has('_rels/.rels'));
 const doc=files.get('word/document.xml').data;
 for(const value of ['Service &amp; repair','Example Co.','&lt;script&gt;Literal&lt;/script&gt;','Price: $120 — café','Document draft — review before use','<w:sectPr>'])assert.ok(doc.includes(value),value);
 assert.ok(!doc.includes('<script>'));
});
test('CRC32 known vector, XML controls and export limits',()=>{
 assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926);
 assert.equal(escapeXml('a\u0001&<'), 'a&amp;&lt;');
 assert.equal(wordFilename('../Agreement: 1'),'Agreement 1.docx');
 assert.throws(()=>createWordDocument({body:' '}));assert.throws(()=>createWordDocument({body:'x'.repeat(16001)}));
});
