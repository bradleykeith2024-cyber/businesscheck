import {contractStatuses,contractStatusLabels,contractDeadlines,localContractDate,validContractDate} from './contract-tracking.js';
import {customerTemplateOptions,customerTemplateFields} from './document-customer-fields.js';
import {documentAIModes,documentAIPrompt} from './document-ai.js';
import {reviewDocument} from './document-review.js';
import {createWordDocument,wordFilename} from './document-word.js';
import {openDocumentPrint} from './document-print.js';
import {documentTemplates,populateTemplate,populateTemplateBody} from './document-templates.js';
import {customerRequest,customerDocument,saveCustomerDocument} from './customer-api.js';
import {validContractPayload} from './server-preparation/contract-validation.js';
export function mountTemplateLibrary(root,businessName='',workspace,logo=''){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 const select=el('select'),form=el('form'),draft=el('textarea'),notice=el('p'),generate=el('button','Generate editable draft'),copy=el('button','Copy document'),download=el('button','Download text file'),print=el('button','Print / Save as PDF'),word=el('button','Download Word (.docx)');
 const saved=el('section'),list=el('ul'),name=el('input'),save=el('button','Save draft'),newDraft=el('button','New draft'),refresh=el('button','Refresh saved documents'),savedNotice=el('p');
 name.maxLength=160;save.type=newDraft.type=refresh.type='button';savedNotice.setAttribute('role','status');
 let records=[],templates=[],revision=0,current=null,templateId=null,ready=false,busy=false,dirty=false,customEditing=null;
 const trackingStatus=el('select'),expires=el('input'),renewal=el('input'),filterStatus=el('select'),deadlines=el('section');
 for(const key of contractStatuses)trackingStatus.add(new Option(contractStatusLabels[key],key));
 filterStatus.add(new Option('All statuses',''));for(const key of contractStatuses)filterStatus.add(new Option(contractStatusLabels[key],key));
 for(const input of [expires,renewal]){input.type='date';input.min='1900-01-01';input.max='2200-12-31';}
 saved.append(el('h3','Saved business documents'),refresh,savedNotice,deadlines,field('Filter documents',filterStatus),list,field('Document name',name),field('Tracking status',trackingStatus),field('Expiration date (optional)',expires),field('Renewal review date (optional)',renewal),el('p','Tracking status and dates are entered manually. They do not sign, renew, cancel or send an agreement. Review reminders appear here when you open the workspace.'),save,newDraft);
 const groups=new Map();
 for(const template of documentTemplates){if(!groups.has(template.category)){const group=el('optgroup');group.label=template.category;groups.set(template.category,group);select.append(group);}groups.get(template.category).append(new Option(template.name,template.id));}
 const customGroup=el('optgroup');customGroup.label='Your custom templates';select.append(customGroup);
 const customPanel=el('details'),customTitle=el('summary','Custom reusable templates'),customName=el('input'),customBody=el('textarea'),customSave=el('button','Save reusable template'),customNew=el('button','New custom template'),customList=el('ul'),customNotice=el('p');
 customName.maxLength=160;customBody.maxLength=16000;customBody.rows=10;customBody.style.width='100%';customSave.type=customNew.type='button';customNotice.setAttribute('role','status');
 customPanel.append(customTitle,el('p','Use double-braced placeholders: business, customer, date, location, scope, schedule, payment. Keep reusable wording free of specific customer details.'),field('Template name',customName),field('Reusable wording',customBody),customSave,customNew,customNotice,customList);
 function refreshCustomOptions(){const previous=select.value;customGroup.replaceChildren();for(const t of templates)customGroup.append(new Option(t.name,t.id));if(Array.from(select.options).some(o=>o.value===previous))select.value=previous;}
 const fields={};
 for(const [key,label] of [['business','Business name'],['customer','Customer, employee or other party'],['date','Date'],['location','Location'],['scope','Work or service description'],['schedule','Schedule or timing'],['payment','Price and payment terms']]){
  const n=el(['scope','schedule','payment'].includes(key)?'textarea':'input');n.maxLength=2000;if(n.tagName==='TEXTAREA')n.rows=3;if(key==='business')n.value=businessName;fields[key]=n;form.append(field(label,n));
 }
 generate.type='submit';copy.type=download.type=print.type=word.type='button';draft.rows=20;draft.maxLength=16000;draft.style.width='100%';draft.style.boxSizing='border-box';draft.setAttribute('aria-label','Editable document draft');notice.setAttribute('role','status');
 const customerSelect=el('select'),customerRefresh=el('button','Refresh customers'),customerApply=el('button','Fill from customer'),customerNotice=el('p');customerRefresh.type=customerApply.type='button';customerApply.disabled=true;customerNotice.setAttribute('role','status');let customers=[],customersLoading=false;customerSelect.add(new Option('Choose a customer (optional)',''));
 const customerPanel=el('section');customerPanel.append(field('Existing customer',customerSelect),customerRefresh,customerApply,customerNotice);
 form.prepend(field('Choose template',select),customerPanel);form.append(generate);
 const reviewPanel=el('details'),reviewTitle=el('summary','Document completeness check'),reviewResults=el('div'),check=el('button','Check document');check.type='button';reviewPanel.append(reviewTitle,el('p','Checks for visible placeholders and blank lines, not legal validity, required clauses or signatures.'),check,reviewResults);
 const aiPanel=el('details'),aiTitle=el('summary','AI-assisted wording and review'),aiMode=el('select'),aiExcerpt=el('textarea'),aiOutput=el('textarea'),aiStatus=el('p'),aiRun=el('button','Request AI suggestion'),aiCopy=el('button','Copy suggestion');let aiBusy=false,aiTicket=0;
 for(const [key,label] of [['polish','Professional wording'],['simplify','Simplify wording'],['review','Review questions and unclear terms']])aiMode.add(new Option(label,key));
 aiExcerpt.maxLength=2500;aiExcerpt.rows=7;aiOutput.rows=7;aiOutput.readOnly=true;aiRun.type=aiCopy.type='button';aiCopy.disabled=true;aiStatus.setAttribute('role','status');
 aiPanel.append(aiTitle,el('p','Optional: paste only the excerpt you want help with, after removing personal information, confidential terms and signatures. This excerpt will be sent to the AI service and uses your existing AI allowance. Suggestions are not legal advice.'),field('Action',aiMode),field('Redacted excerpt (maximum 2,500 characters)',aiExcerpt),aiRun,aiStatus,field('Suggested wording or review notes',aiOutput),aiCopy,el('p','Review the response and manually paste any wording you approve into your document. AI never changes or saves the original draft automatically.'));
 root.replaceChildren(el('h2','Business document templates'),el('p','Editable starting drafts for service businesses. Contracts and employee forms must be reviewed for your jurisdiction and circumstances before use. These are not legal advice or guaranteed compliant forms. Information is not sent to AI unless you explicitly submit an excerpt using the optional AI tool. Drafts are stored in this business workspace only when you save them. Do not enter unnecessary sensitive personal information.'),saved,customPanel,form,el('h3','Document editor'),draft,reviewPanel,aiPanel,copy,download,word,print,notice);
 form.onsubmit=e=>{e.preventDefault();if(busy)return;if(draft.value&&!window.confirm('Replace the current document draft?'))return;resetAI();const custom=templates.find(t=>t.id===select.value),values=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]));templateId=custom?'custom':select.value;trackingStatus.value='draft';expires.value=renewal.value='';draft.value=custom?populateTemplateBody(custom.body,values):populateTemplate(select.value,values);dirty=true;if(!name.value.trim())name.value=custom?.name||documentTemplates.find(t=>t.id===templateId).name;sync();notice.textContent='Draft created. Review and complete all remaining bracketed sections.';};
 copy.onclick=async()=>{if(!draft.value.trim())return;try{await navigator.clipboard.writeText(draft.value);notice.textContent='Document copied.';}catch{draft.select();notice.textContent='Clipboard unavailable. Copy the selected text manually.';}};
 download.onclick=()=>{if(!draft.value.trim())return;const url=URL.createObjectURL(new Blob([draft.value],{type:'text/plain;charset=utf-8'}));const a=el('a');a.href=url;a.download='businesscheck-document.txt';root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='Text document exported.';};

 word.onclick=()=>{if(!draft.value.trim())return;try{const bytes=createWordDocument({name:name.value.trim(),body:draft.value,businessName}),url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));const a=el('a');a.href=url;a.download=wordFilename(name.value);root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice.textContent='Word document export started.';}catch(error){notice.textContent=error instanceof Error?error.message:'Word export unavailable.';}};
 print.onclick=()=>{if(!draft.value.trim())return;if(openDocumentPrint({name:name.value.trim()||'Business document',body:draft.value,businessName,logo}))notice.textContent='Print preview opened. Choose Print / Save as PDF there.';else notice.textContent='Unable to open print preview. Allow popups and retry.';};
 function showReview(){
  reviewResults.replaceChildren();if(!draft.value.trim()){reviewResults.append(el('p','Create or open a draft first.'));return;}
  try{const review=reviewDocument(draft.value);reviewResults.append(el('p',review.prompts.length+' possible unresolved drafting prompt(s). '+review.signatureLines.length+' line(s) containing blanks. '+review.checklistLines.length+' unchecked checklist item(s).'));
   if(review.prompts.length){const list=el('ul');for(const prompt of review.prompts.slice(0,40))list.append(el('li','Line '+prompt.line+': '+prompt.text));reviewResults.append(list);if(review.prompts.length>40)reviewResults.append(el('p','Showing the first 40 prompts.'));}
   if(review.containsDraftLabel)reviewResults.append(el('p','The document contains the word “draft”. Review its intended status.'));
   reviewResults.append(el('p','Blank signature fields and unchecked items may be intentional. No detected prompts does not mean the document is legally complete.'));
  }catch(error){reviewResults.append(el('p',error instanceof Error?error.message:'Unable to check document.'));}
 }
 check.onclick=showReview;reviewPanel.addEventListener('toggle',()=>{if(reviewPanel.open)showReview();});
 function resetAI(){++aiTicket;aiExcerpt.value=aiOutput.value='';aiStatus.textContent='';aiRun.disabled=aiBusy||busy;aiCopy.disabled=true;}
 aiExcerpt.oninput=aiMode.onchange=()=>{++aiTicket;aiOutput.value='';aiCopy.disabled=true;aiStatus.textContent='';};
 aiRun.onclick=async()=>{if(aiBusy||busy)return;let message;try{message=documentAIPrompt(aiMode.value,aiExcerpt.value);}catch(error){aiStatus.textContent=error.message;return;}if(!window.confirm('Send this redacted excerpt to the AI service using your existing AI allowance?'))return;const ticket=++aiTicket;aiBusy=true;aiRun.disabled=true;aiCopy.disabled=true;aiOutput.value='';aiStatus.textContent='Preparing suggestion…';try{const answer=await customerRequest('chat',{method:'POST',body:{workspace,message,useBusinessProfile:false,webSearch:false}});if(ticket!==aiTicket)return;if(typeof answer.response!=='string'||!answer.response.trim()||answer.response.length>16000)throw Error('Invalid response');aiOutput.value=answer.response;aiCopy.disabled=false;aiStatus.textContent='Suggestion ready. Review it before using it.';}catch(error){if(ticket===aiTicket)aiStatus.textContent=error.status===429?'AI allowance reached. Use the local editor instead.':'AI suggestion unavailable. Your document has not changed.';}finally{aiBusy=false;aiRun.disabled=busy;}};
 aiCopy.onclick=async()=>{if(!aiOutput.value)return;try{await navigator.clipboard.writeText(aiOutput.value);aiStatus.textContent='Suggestion copied.';}catch{aiOutput.focus();aiOutput.select();aiStatus.textContent='Copy the selected text manually.';}};
 function sync(){
  aiRun.disabled=busy||aiBusy;
  check.disabled=busy||!draft.value.trim();if(reviewPanel.open)showReview();else reviewResults.replaceChildren();
  save.disabled=busy||!ready||!templateId||!draft.value.trim();
  copy.disabled=download.disabled=print.disabled=word.disabled=busy||!draft.value.trim();
  newDraft.disabled=refresh.disabled=busy;
  for(const control of form.elements)control.disabled=busy;
  customerSelect.disabled=customerRefresh.disabled=busy||customersLoading;customerApply.disabled=busy||customersLoading||!customers.some(c=>c.id===customerSelect.value);
  name.disabled=draft.disabled=trackingStatus.disabled=expires.disabled=renewal.disabled=busy;
  deadlines.replaceChildren(el('h4','Renewal and expiration watch (next 30 days)'));
  const due=contractDeadlines(records,localContractDate());
  if(!due.length)deadlines.append(el('p','No recorded active or sent document deadlines due within 30 days.'));
  else{const dl=el('ul');for(const item of due){const when=item.daysRemaining<0?Math.abs(item.daysRemaining)+' day(s) overdue':item.daysRemaining===0?'Due today':'Due in '+item.daysRemaining+' day(s)';dl.append(el('li',item.name+' — '+item.type+': '+item.date+' ('+when+')'));}deadlines.append(dl);}
  customName.disabled=customBody.disabled=customNew.disabled=busy||!ready;customSave.disabled=busy||!ready;
  customList.replaceChildren();for(const t of templates){const li=el('li'),edit=el('button',t.name),remove=el('button','Delete template');edit.type=remove.type='button';edit.disabled=remove.disabled=busy||!ready;edit.onclick=()=>{if(busy)return;if((customName.value||customBody.value)&&!window.confirm('Replace custom template editor contents?'))return;customEditing=t.id;customName.value=t.name;customBody.value=t.body;customPanel.open=true;};remove.onclick=()=>{if(!busy&&window.confirm('Delete this reusable template? Existing documents will be kept.'))void persist(records,current,false,templates.filter(x=>x.id!==t.id),true);};li.append(edit,remove);customList.append(li);}
  list.replaceChildren();
  for(const record of records){
   const state=record.status??'draft';if(filterStatus.value&&filterStatus.value!==state)continue;
   const row=el('li'),open=el('button',record.name),remove=el('button','Delete');
   open.type=remove.type='button';open.disabled=remove.disabled=busy||!ready;
   remove.setAttribute('aria-label','Delete '+record.name);
   open.onclick=()=>{if(!busy&&(!dirty||window.confirm('Discard unsaved edits?'))){resetAI();current=record.id;templateId=record.templateId;if(templateId!=='custom')select.value=templateId;name.value=record.name;draft.value=record.body;trackingStatus.value=record.status??'draft';expires.value=record.expiresOn??'';renewal.value=record.renewalReviewOn??'';dirty=false;sync();}};
   remove.onclick=()=>{if(!busy&&window.confirm('Delete '+record.name+' from this workspace?'))void persist(records.filter(r=>r.id!==record.id),record.id===current?null:current,record.id===current);};
   row.append(open,el('span',' — '+contractStatusLabels[state]+(record.expiresOn?' · Expires '+record.expiresOn:'')+(record.renewalReviewOn?' · Review '+record.renewalReviewOn:'')),remove);list.append(row);
  }
 }
 function clear(){resetAI();current=null;templateId=null;name.value='';draft.value='';trackingStatus.value='draft';expires.value=renewal.value='';dirty=false;form.reset();fields.business.value=businessName;}
 async function load(){
  if(busy)return;busy=true;ready=false;sync();
  try{
   let doc;try{doc=await customerDocument(workspace,'contracts');}catch(error){if(error.status!==404)throw error;doc={payload:{documents:[]},revision:0};}
   if(!validContractPayload(doc.payload)||!Number.isSafeInteger(doc.revision)||doc.revision<0)throw Error('Invalid saved records');
   records=doc.payload.documents;templates=doc.payload.templates??[];refreshCustomOptions();customEditing=null;customName.value=customBody.value='';revision=doc.revision;ready=true;clear();savedNotice.textContent=records.length+' saved document(s).';
  }catch{records=[];savedNotice.textContent='Saved documents unavailable. Copy or export drafts locally.';}
  finally{busy=false;sync();}
 }
 async function persist(next,nextCurrent,clearAfter=false,nextTemplates=templates,templateChange=false){
  if(busy||!ready)return;
  if(!validContractPayload({documents:next,templates:nextTemplates})){savedNotice.textContent='Invalid record or storage limit reached (50 documents, 20 reusable templates).';return;}
  busy=true;sync();
  try{
   const response=await saveCustomerDocument(workspace,'contracts',{documents:next,templates:nextTemplates},revision);
   if(response.revision!==revision+1)throw Error('Unconfirmed revision');
   records=next;templates=nextTemplates;refreshCustomOptions();revision=response.revision;current=nextCurrent;if(templateChange){customEditing=null;customName.value=customBody.value='';customNotice.textContent='Reusable templates updated.';}if(clearAfter)clear();
   else if(!templateChange&&nextCurrent&&next.find(r=>r.id===nextCurrent)?.body===draft.value&&next.find(r=>r.id===nextCurrent)?.name===name.value.trim())dirty=false;
   savedNotice.textContent='Saved documents updated.';
  }catch{ready=false;savedNotice.textContent='Save not confirmed. Copy unsaved edits before refreshing to resolve conflicts.';}
  finally{busy=false;sync();}
 }
 customSave.onclick=()=>{if(busy||!ready)return;const n=customName.value.trim(),body=customBody.value;if(!n||!body.trim()){customNotice.textContent='Enter a name and reusable wording.';return;}const id=customEditing??'custom-'+crypto.randomUUID();void persist(records,current,false,[{id,name:n,body},...templates.filter(t=>t.id!==id)],true);};
 customNew.onclick=()=>{if(!busy&&window.confirm('Clear reusable template editor?')){customEditing=null;customName.value=customBody.value='';}};
 save.onclick=()=>{if(busy||!ready||!templateId||!draft.value.trim())return;if(!name.value.trim()){savedNotice.textContent='Enter a document name.';name.focus();return;}if([expires,renewal].some(input=>input.validity.badInput||(input.value&&!validContractDate(input.value)))){savedNotice.textContent='Enter valid tracking dates.';return;}const id=current??crypto.randomUUID(),record={id,name:name.value.trim(),templateId,body:draft.value,status:trackingStatus.value,expiresOn:expires.value,renewalReviewOn:renewal.value,updatedAt:Date.now()};void persist([record,...records.filter(r=>r.id!==id)],id);};
 name.oninput=()=>{dirty=true;sync();};draft.oninput=()=>{dirty=true;if(trackingStatus.value!=='draft')trackingStatus.value='draft';sync();};
 trackingStatus.onchange=expires.onchange=renewal.onchange=()=>{dirty=true;sync();};filterStatus.onchange=sync;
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
