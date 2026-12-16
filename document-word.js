// Minimal, uncompressed ZIP / OOXML export. No external services or libraries.
const encoder=new TextEncoder();
const xmlHeader='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export function escapeXml(value){
 return String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
}
export function crc32(bytes){
 let crc=0xffffffff;
 for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
function header(length){const bytes=new Uint8Array(length),v=new DataView(bytes.buffer);return {bytes,u16:(p,x)=>v.setUint16(p,x,true),u32:(p,x)=>v.setUint32(p,x,true)};}
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}return out;}
function zip(files){
 const local=[],central=[];let offset=0,centralSize=0;
 for(const [name,content] of Object.entries(files)){
  const filename=encoder.encode(name),data=encoder.encode(content),crc=crc32(data);
  const l=header(30);l.u32(0,0x04034b50);l.u16(4,20);l.u16(12,33);l.u32(14,crc);l.u32(18,data.length);l.u32(22,data.length);l.u16(26,filename.length);
  local.push(l.bytes,filename,data);
  const c=header(46);c.u32(0,0x02014b50);c.u16(4,20);c.u16(6,20);c.u16(14,33);c.u32(16,crc);c.u32(20,data.length);c.u32(24,data.length);c.u16(28,filename.length);c.u32(42,offset);
  central.push(c.bytes,filename);centralSize+=46+filename.length;offset+=30+filename.length+data.length;
 }
 const end=header(22);end.u32(0,0x06054b50);end.u16(8,Object.keys(files).length);end.u16(10,Object.keys(files).length);end.u32(12,centralSize);end.u32(16,offset);
 return concat([...local,...central,end.bytes]);
}
function paragraph(text,{size=22,bold=false,color='162C40',after=100}={}){
 return '<w:p><w:pPr><w:spacing w:after="'+after+'"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>'+(bold?'<w:b/>':'')+'<w:color w:val="'+color+'"/><w:sz w:val="'+size+'"/></w:rPr><w:t xml:space="preserve">'+escapeXml(text)+'</w:t></w:r></w:p>';
}
export function createWordDocument({name,body,businessName}){
 if(typeof body!=='string'||!body.trim()||body.length>16000)throw Error('Enter a document of up to 16,000 characters.');
 const paragraphs=[paragraph(String(businessName||'Business document').slice(0,160),{size:34,bold:true,color:'247BA0',after:200}),paragraph(String(name||'Untitled document').slice(0,160),{size:28,bold:true}),paragraph('Document draft — review before use',{size:18,color:'536779',after:240}),...body.replace(/\r\n?/g,'\n').split('\n').map(line=>paragraph(line))].join('');
 return zip({
 '[Content_Types].xml':xmlHeader+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
 '_rels/.rels':xmlHeader+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
 'word/document.xml':xmlHeader+'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paragraphs+'<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
 });
}
export function wordFilename(name){return (String(name||'businesscheck-document').replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,100)||'businesscheck-document')+'.docx';}
