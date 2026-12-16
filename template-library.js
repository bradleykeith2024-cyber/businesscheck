import {documentTemplates,populateTemplate} from './document-templates.js';
export function mountTemplateLibrary(root,businessName=''){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 const select=el('select'),form=el('form'),draft=el('textarea'),notice=el('p'),generate=el('button','Generate editable draft'),copy=el('button','Copy document'),download=el('button','Download text file');
 const groups=new Map();
 for(const template of documentTemplates){if(!groups.has(template.category)){const group=el('optgroup');group.label=template.category;groups.set(template.category,group);select.append(group);}groups.get(template.category).append(new Option(template.name,template.id));}
 const fields={};
 for(const [key,label] of [['business','Business name'],['customer','Customer, employee or other party'],['date','Date'],['location','Location'],['scope','Work or service description'],['schedule','Schedule or timing'],['payment','Price and payment terms']]){
  const n=el(['scope','schedule','payment'].includes(key)?'textarea':'input');n.maxLength=2000;if(n.tagName==='TEXTAREA')n.rows=3;if(key==='business')n.value=businessName;fields[key]=n;form.append(field(label,n));
 }
 generate.type='submit';copy.type=download.type='button';draft.rows=20;draft.style.width='100%';draft.style.boxSizing='border-box';draft.setAttribute('aria-label','Editable document draft');notice.setAttribute('role','status');
 form.prepend(field('Choose template',select));form.append(generate);
 root.replaceChildren(el('h2','Business document templates'),el('p','Editable starting drafts for service businesses. Contracts and employee forms must be reviewed for your jurisdiction and circumstances before use. These are not legal advice or guaranteed compliant forms. Information entered here is not sent to AI or saved to the workspace.'),form,el('h3','Document editor'),draft,copy,download,notice);
 form.onsubmit=e=>{e.preventDefault();if(draft.value&&!window.confirm('Replace the current document draft?'))return;draft.value=populateTemplate(select.value,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));notice.textContent='Draft created. Review and complete all remaining bracketed sections.';};
 copy.onclick=async()=>{if(!draft.value.trim())return;try{await navigator.clipboard.writeText(draft.value);notice.textContent='Document copied.';}catch{draft.select();notice.textContent='Clipboard unavailable. Copy the selected text manually.';}};
 download.onclick=()=>{if(!draft.value.trim())return;const url=URL.createObjectURL(new Blob([draft.value],{type:'text/plain;charset=utf-8'}));const a=el('a');a.href=url;a.download='businesscheck-document.txt';root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='Text document exported.';};
}
