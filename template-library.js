import {customerTemplateOptions,customerTemplateFields} from './document-customer-fields.js';
import {openDocumentPrint} from './document-print.js';
import {documentTemplates,populateTemplate} from './document-templates.js';
import {customerDocument,saveCustomerDocument} from './customer-api.js';
import {validContractPayload} from './server-preparation/contract-validation.js';
export function mountTemplateLibrary(root,businessName='',workspace,logo=''){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 const select=el('select'),form=el('form'),draft=el('textarea'),notice=el('p'),generate=el('button','Generate editable draft'),copy=el('button','Copy document'),download=el('button','Download text file'),print=el('button','Print / Save as PDF');
 const saved=el('section'),list=el('ul'),name=el('input'),save=el('button','Save draft'),newDraft=el('button','New draft'),refresh=el('button','Refresh saved documents'),savedNotice=el('p');
 name.maxLength=160;save.type=newDraft.type=refresh.type='button';savedNotice.setAttribute('role','status');
 let records=[],revision=0,current=null,templateId=null,ready=false,busy=false,dirty=false;
 saved.append(el('h3','Saved business documents'),refresh,savedNotice,list,field('Document name',name),save,newDraft);
 const groups=new Map();
 for(const template of documentTemplates){if(!groups.has(template.category)){const group=el('optgroup');group.label=template.category;groups.set(template.category,group);select.append(group);}groups.get(template.category).append(new Option(template.name,template.id));}
 const fields={};
 for(const [key,label] of [['business','Business name'],['customer','Customer, employee or other party'],['date','Date'],['location','Location'],['scope','Work or service description'],['schedule','Schedule or timing'],['payment','Price and payment terms']]){
  const n=el(['scope','schedule','payment'].includes(key)?'textarea':'input');n.maxLength=2000;if(n.tagName==='TEXTAREA')n.rows=3;if(key==='business')n.value=businessName;fields[key]=n;form.append(field(label,n));
 }
 generate.type='submit';copy.type=download.type=print.type='button';draft.rows=20;draft.maxLength=16000;draft.style.width='100%';draft.style.boxSizing='border-box';draft.setAttribute('aria-label','Editable document draft');notice.setAttribute('role','status');
 const customerSelect=el('select'),customerRefresh=el('button','Refresh customers'),customerApply=el('button','Fill from customer'),customerNotice=el('p');customerRefresh.type=customerApply.type='button';customerApply.disabled=true;customerNotice.setAttribute('role','status');let customers=[],customersLoading=false;customerSelect.add(new Option('Choose a customer (optional)',''));
 const customerPanel=el('section');customerPanel.append(field('Existing customer',customerSelect),customerRefresh,customerApply,customerNotice);
 form.prepend(field('Choose template',select),customerPanel);form.append(generate);
 root.replaceChildren(el('h2','Business document templates'),el('p','Editable starting drafts for service businesses. Contracts and employee forms must be reviewed for your jurisdiction and circumstances before use. These are not legal advice or guaranteed compliant forms. Information is not sent to AI. Drafts are stored in this business workspace only when you save them. Do not enter unnecessary sensitive personal information.'),saved,form,el('h3','Document editor'),draft,copy,download,print,notice);
 form.onsubmit=e=>{e.preventDefault();if(busy)return;if(draft.value&&!window.confirm('Replace the current document draft?'))return;templateId=select.value;draft.value=populateTemplate(select.value,Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));dirty=true;if(!name.value.trim())name.value=documentTemplates.find(t=>t.id===templateId).name;sync();notice.textContent='Draft created. Review and complete all remaining bracketed sections.';};
 copy.onclick=async()=>{if(!draft.value.trim())return;try{await navigator.clipboard.writeText(draft.value);notice.textContent='Document copied.';}catch{draft.select();notice.textContent='Clipboard unavailable. Copy the selected text manually.';}};
 download.onclick=()=>{if(!draft.value.trim())return;const url=URL.createObjectURL(new Blob([draft.value],{type:'text/plain;charset=utf-8'}));const a=el('a');a.href=url;a.download='businesscheck-document.txt';root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='Text document exported.';};

 print.onclick=()=>{if(!draft.value.trim())return;if(openDocumentPrint({name:name.value.trim()||'Business document',body:draft.value,businessName,logo}))notice.textContent='Print preview opened. Choose Print / Save as PDF there.';else notice.textContent='Unable to open print preview. Allow popups and retry.';};
 function sync(){
  save.disabled=busy||!ready||!templateId||!draft.value.trim();
  copy.disabled=download.disabled=print.disabled=busy||!draft.value.trim();
  newDraft.disabled=refresh.disabled=busy;
  for(const control of form.elements)control.disabled=busy;
  customerSelect.disabled=customerRefresh.disabled=busy||customersLoading;customerApply.disabled=busy||customersLoading||!customers.some(c=>c.id===customerSelect.value);
  name.disabled=draft.disabled=busy;
  list.replaceChildren();
  for(const record of records){
   const row=el('li'),open=el('button',record.name),remove=el('button','Delete');
   open.type=remove.type='button';open.disabled=remove.disabled=busy||!ready;
   remove.setAttribute('aria-label','Delete '+record.name);
   open.onclick=()=>{if(!busy&&(!dirty||window.confirm('Discard unsaved edits?'))){current=record.id;templateId=record.templateId;select.value=templateId;name.value=record.name;draft.value=record.body;dirty=false;sync();}};
   remove.onclick=()=>{if(!busy&&window.confirm('Delete '+record.name+' from this workspace?'))void persist(records.filter(r=>r.id!==record.id),record.id===current?null:current,record.id===current);};
   row.append(open,remove);list.append(row);
  }
 }
 function clear(){current=null;templateId=null;name.value='';draft.value='';dirty=false;form.reset();fields.business.value=businessName;}
 async function load(){
  if(busy)return;busy=true;ready=false;sync();
  try{
   let doc;try{doc=await customerDocument(workspace,'contracts');}catch(error){if(error.status!==404)throw error;doc={payload:{documents:[]},revision:0};}
   if(!validContractPayload(doc.payload)||!Number.isSafeInteger(doc.revision)||doc.revision<0)throw Error('Invalid saved records');
   records=doc.payload.documents;revision=doc.revision;ready=true;clear();savedNotice.textContent=records.length+' saved document(s).';
  }catch{records=[];savedNotice.textContent='Saved documents unavailable. Copy or export drafts locally.';}
  finally{busy=false;sync();}
 }
 async function persist(next,nextCurrent,clearAfter=false){
  if(busy||!ready)return;
  if(!validContractPayload({documents:next})){savedNotice.textContent='Invalid draft or 50-document limit reached.';return;}
  busy=true;sync();
  try{
   const response=await saveCustomerDocument(workspace,'contracts',{documents:next},revision);
   if(response.revision!==revision+1)throw Error('Unconfirmed revision');
   records=next;revision=response.revision;current=nextCurrent;if(clearAfter)clear();
   else if(nextCurrent&&next.find(r=>r.id===nextCurrent)?.body===draft.value&&next.find(r=>r.id===nextCurrent)?.name===name.value.trim())dirty=false;
   savedNotice.textContent='Saved documents updated.';
  }catch{ready=false;savedNotice.textContent='Save not confirmed. Copy unsaved edits before refreshing to resolve conflicts.';}
  finally{busy=false;sync();}
 }
 save.onclick=()=>{if(busy||!ready||!templateId||!draft.value.trim())return;if(!name.value.trim()){savedNotice.textContent='Enter a document name.';name.focus();return;}const id=current??crypto.randomUUID(),record={id,name:name.value.trim(),templateId,body:draft.value,updatedAt:Date.now()};void persist([record,...records.filter(r=>r.id!==id)],id);};
 name.oninput=draft.oninput=()=>{dirty=true;sync();};
 newDraft.onclick=()=>{if(!busy&&(!dirty||window.confirm('Discard unsaved edits?'))){clear();sync();}};
 refresh.onclick=()=>{if(!busy&&(!dirty||window.confirm('Discard unsaved edits and refresh?')))void load();};
 async function loadCustomers(){
  if(customersLoading||busy)return;customersLoading=true;customers=[];customerSelect.replaceChildren(new Option('Choose a customer (optional)',''));sync();
  try{let doc;try{doc=await customerDocument(workspace,'customers');}catch(error){if(error.status!==404)throw error;doc={payload:{records:[]}};}customers=customerTemplateOptions(doc.payload);for(const customer of customers)customerSelect.add(new Option(customer.name+(customer.service?' — '+customer.service:''),customer.id));customerNotice.textContent=customers.length?customers.length+' customer records available.':'No saved customers. Enter details manually.';}
  catch{customerNotice.textContent='Customer list unavailable. Enter details manually.';}
  finally{customersLoading=false;sync();}
 }
 customerSelect.onchange=()=>sync();customerRefresh.onclick=()=>void loadCustomers();
 customerApply.onclick=()=>{if(busy||customersLoading)return;const customer=customers.find(c=>c.id===customerSelect.value);if(!customer)return;const values=customerTemplateFields(customer);if(Object.entries(values).some(([k,v])=>fields[k].value.trim()&&fields[k].value.trim()!==v)&&!window.confirm('Replace the customer name and available service description in the template fields?'))return;for(const [k,v] of Object.entries(values))fields[k].value=v;customerNotice.textContent='Customer fields filled. Generate the draft to apply them; existing document text is unchanged.';};
 void load().then(()=>loadCustomers());
}
