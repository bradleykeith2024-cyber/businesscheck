// Print/export remains local in the browser. All document content is rendered as text.
export function validPrintLogo(logo){
 return typeof logo==='string'&&logo.length<=275000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo);
}
export function renderDocumentPrint(doc,{name,body,businessName,logo}){
 const el=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 doc.title=String(name||'Business document');
 const style=el('style',`@page { size: auto; margin: 18mm; }
 *{box-sizing:border-box} body{margin:0;color:#162c40;font:11pt/1.55 Arial,sans-serif;background:white}
 header{display:flex;align-items:center;gap:18px;border-bottom:2px solid #247ba0;padding-bottom:14px;margin-bottom:22px}
 header img{max-width:120px;max-height:72px;object-fit:contain} header h1{font-size:18pt;margin:0;overflow-wrap:anywhere}
 h2{font-size:15pt;margin:0 0 12px;overflow-wrap:anywhere}
 .draft-label{font-size:9pt;color:#536779;margin:0 0 18px}
 article{white-space:pre-wrap;overflow-wrap:anywhere;widows:3;orphans:3}
 @media screen{body{max-width:820px;margin:32px auto;padding:24px} .toolbar{margin-bottom:20px} }
 @media print{.toolbar{display:none}header{break-after:avoid}h2{break-after:avoid}}`);
 doc.head.append(style);
 const toolbar=el('div');toolbar.className='toolbar';const print=el('button','Print / Save as PDF');print.type='button';print.onclick=()=>doc.defaultView?.print();toolbar.append(print);
 const header=el('header');
 if(validPrintLogo(logo)){const image=el('img');image.src=logo;image.alt='Company logo';header.append(image);}
 header.append(el('h1',String(businessName||'Business document')));
 const draftLabel=el('p','Document draft — review before use');draftLabel.className='draft-label';
 doc.body.replaceChildren(toolbar,header,el('h2',String(name||'Untitled document')),draftLabel,el('article',String(body||'')));
 return print;
}
export function openDocumentPrint(data){
 const popup=window.open('','_blank');
 if(!popup)return false;
 try{popup.opener=null;renderDocumentPrint(popup.document,data);popup.focus();return true;}
 catch{popup.close();return false;}
}
