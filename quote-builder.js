import {validEstimateQuoteDraft} from './job-intelligence.js';
import {customerDocument,saveCustomerDocument} from './customer-api.js';
import {validFinancialRecord,validFinancialPayload,validCustomerLinkId,paymentAuditEntries,canVoidInvoice} from './server-preparation/financial-validation.js';
export {validFinancialRecord};
// Search only records already loaded for the selected workspace. No API calls or stored queries.
const quoteStatuses=['draft','sent','accepted','declined'];
const invoiceStatuses=['draft','issued','void'];
export function matchesFinancialRecord(record,kind,query='',status=''){
 const statuses=kind==='invoice'?invoiceStatuses:quoteStatuses;
 const recorded=statuses.includes(record.status)?record.status:'draft';
 if(status&&recorded!==status)return false;
 const reference=(kind==='invoice'?'INV-':'Q-')+record.id;
 const searchable=[reference,record.customer,...record.items.map(item=>item.description)].join(' ').toLowerCase();
 return query.trim().toLowerCase().split(/\s+/).every(term=>searchable.includes(term));
}
function createFinancialFilter(kind,list){
 const plural=kind==='invoice'?'invoices':'quotes',statuses=kind==='invoice'?invoiceStatuses:quoteStatuses;
 const panel=document.createElement('div'),searchLabel=document.createElement('label'),search=document.createElement('input');
 searchLabel.textContent='Search saved '+plural+' ';searchLabel.style.display='block';
 search.type='search';search.placeholder='Customer, reference or service';search.autocomplete='off';search.maxLength=120;
 search.style.cssText='display:block;width:100%;min-height:44px;padding:10px;border:1px solid #b8c9d9;border-radius:8px';
 searchLabel.append(search);
 const statusLabel=document.createElement('label'),status=document.createElement('select');
 statusLabel.textContent='Filter '+plural+' by status ';statusLabel.style.display='block';
 status.setAttribute('aria-label','Filter '+plural+' by status');
 status.add(new Option('All statuses',''));for(const value of statuses)status.add(new Option(value[0].toUpperCase()+value.slice(1),value));
 statusLabel.append(status);
 const count=document.createElement('p');count.setAttribute('role','status');count.hidden=true;
 panel.append(searchLabel,statusLabel,count);
 let records=[];
 function apply(){
  let shown=0;
  records.forEach((record,i)=>{const visible=matchesFinancialRecord(record,kind,search.value,status.value);list.children[i].hidden=!visible;if(visible)shown++;});
  count.hidden=records.length===0;
  count.textContent=shown?shown+' of '+records.length+' '+plural+' shown.':'No matching '+plural+'. Try another search or status.';
 }
 search.oninput=apply;status.onchange=apply;
 return {panel,refresh(next){records=next;apply();}};
}
// Only a service title crosses the tool boundary; no customer, price, tax, or payment fields.
export function jobDraftFromAcceptedQuote(quote){
 if(!validFinancialRecord(quote)||quote.status!=='accepted')return null;
 const description=quote.items[0].description.trim().replace(/\s+/g,' ');
 if(!description)return null;
 const suffix=quote.items.length>1?' (+ '+(quote.items.length-1)+' more line items)':'';
 let title='';
 for(const character of description){if(title.length+character.length+suffix.length>160)break;title+=character;}
 return {title:title.trim()+suffix};
}
// Private, editable message drafts. No recipient, delivery, payment link or provider call.
export function financialFollowupDraft(record,kind){
 if(!validFinancialRecord(record)||!validCustomerLinkId(record.id))return null;
 const customer=record.customer.trim().replace(/\s+/g,' ').slice(0,250);
 if(!customer)return null;
 const greeting='Hi '+customer+',\n\n';
 const ref=(kind==='invoice'?'INV-':'Q-')+record.id.toUpperCase();
 if(kind==='quote'&&['sent','accepted'].includes(record.status)){
  const detail=record.status==='accepted'?'Thank you for confirming quote '+ref+'. Please let me know what timing works for you and whether we need to confirm any remaining details.':'I wanted to follow up on quote '+ref+'. Please let me know if you have questions or would like to discuss the next steps.';
  return greeting+detail+'\n\nThank you,\n[business name]';
 }
 if(kind!=='invoice'||record.status!=='issued'||!Number.isSafeInteger(record.paidCents)||record.paidCents>=record.total)return null;
 try{
  const net=paymentAuditEntries(record).reduce((sum,entry)=>sum+entry.amountCents,0);
  if(!Number.isSafeInteger(net)||net!==record.paidCents)return null;
 }catch{return null;}
 const cents=record.total-record.paidCents,formatted='$'+Math.floor(cents/100).toLocaleString('en-US')+'.'+String(cents%100).padStart(2,'0');
 return greeting+'Our records show a remaining balance of '+formatted+' on invoice '+ref+'. If you have already paid or have questions about the invoice, please let me know so I can check our records.\n\nThank you,\n[business name]';
}
// Revalidate the latest same-workspace CRM response before linking an unsaved quote.
// The picker receives only verified opaque IDs and customer display names.
export function quoteCustomerChoices(doc){
 const list=doc?.payload?.records;
 if(!Number.isSafeInteger(doc?.revision)||doc.revision<1||!Array.isArray(list)||list.length>500||new Set(list.map(r=>r?.id)).size!==list.length)throw Error('Invalid customers');
 return new Map(list.filter(r=>validCustomerLinkId(r?.id)&&typeof r.name==='string'&&r.name.trim()&&r.name.trim().length<=250).map(r=>[r.id,r.name.trim()]));
}
export function mountQuoteBuilder(root,profile={},workspace=null,{onPrepareJob}={}){
const heading=document.createElement('h2');heading.textContent='Create a quote';
const form=document.createElement('form'),fields={};
for(const [key,label,type] of [['customer','Customer name','text'],['description','Service description','text'],['quantity','Quantity','number'],['price','Unit price ($)','number'],['tax','Tax rate (%)','number']]){
const l=document.createElement('label'),i=document.createElement('input');l.style.display='block';l.textContent=label+' ';i.type=type;i.required=true;if(type==='number'){i.min=key==='quantity'?'0.01':'0';i.max=key==='tax'?'100':'1000000';i.step='0.01';i.value=key==='quantity'?'1':'0';}else i.maxLength=250;l.append(i);form.append(l);fields[key]=i;}
// A link is explicit. Keep manual quote creation available when the CRM is empty/unavailable.
let linkedId='',linkedRecords=new Map(),clearCustomerSelection=()=>{},canPrepare=()=>false,prepareSavedCustomer=async()=> 'unavailable';
if(workspace){
 const customerLabel=document.createElement('label'),picker=document.createElement('select'),reload=document.createElement('button'),customerStatus=document.createElement('p');
 customerLabel.textContent='Saved customer (optional) ';picker.setAttribute('aria-label','Saved customer (optional)');picker.add(new Option('Enter customer name manually',''));picker.style.maxWidth='100%';customerLabel.append(picker);
 reload.type='button';reload.textContent='Refresh saved customers';customerStatus.setAttribute('role','status');
 form.prepend(customerLabel,reload,customerStatus);
 clearCustomerSelection=()=>{linkedId='';picker.value='';fields.customer.readOnly=false;};
 picker.onchange=()=>{linkedId=linkedRecords.has(picker.value)?picker.value:'';fields.customer.readOnly=!!linkedId;if(linkedId)fields.customer.value=linkedRecords.get(linkedId);form.oninput();};
 async function loadCustomers(){
  if(reload.disabled)return;reload.disabled=picker.disabled=true;customerStatus.textContent='Loading saved customers…';
  try{
   const doc=await customerDocument(workspace,'customers');if(!root.isConnected)return;
   linkedRecords=quoteCustomerChoices(doc);
   picker.replaceChildren(new Option('Enter customer name manually',''));for(const [id,name] of linkedRecords)picker.add(new Option(name,id));
   if(linkedId&&linkedRecords.has(linkedId)){picker.value=linkedId;fields.customer.value=linkedRecords.get(linkedId);form.oninput();}
   else if(linkedId){linkedId='';fields.customer.readOnly=false;form.oninput();}
   customerStatus.textContent=linkedRecords.size?'Choose a saved customer to link the quote, or enter a name manually.':'No usable saved customers yet. Enter a name manually.';
  }catch(error){
   if(!root.isConnected)return;
   linkedRecords.clear();picker.replaceChildren(new Option('Enter customer name manually',''));
   if(linkedId){linkedId='';fields.customer.readOnly=false;form.oninput();}
   customerStatus.textContent=error.status===404?'No saved customers yet. Enter a name manually.':'Saved customers could not be verified. Refresh or enter a name manually.';
  }finally{if(root.isConnected)reload.disabled=picker.disabled=false;}
 }
 prepareSavedCustomer=async id=>{
  if(!validCustomerLinkId(id)||reload.disabled||!root.isConnected||!canPrepare())return 'unavailable';
  reload.disabled=picker.disabled=true;
  try{
   const choices=quoteCustomerChoices(await customerDocument(workspace,'customers'));
   if(!root.isConnected||!canPrepare()||!choices.has(id))return 'unavailable';
   const name=choices.get(id);
   if((linkedId&&linkedId!==id||fields.customer.value.trim()&&fields.customer.value.trim()!==name)&&!window.confirm('Use the selected customer for this quote entry? Other fields will stay as entered. Review them before saving.'))return 'cancelled';
   linkedRecords=choices;picker.replaceChildren(new Option('Enter customer name manually',''));
   for(const [key,value] of linkedRecords)picker.add(new Option(value,key));
   picker.value=id;picker.onchange();
   customerStatus.textContent='Saved customer selected. Review the service, price and tax before saving.';
   return 'prepared';
  }catch{return 'unavailable';}
  finally{if(root.isConnected)reload.disabled=picker.disabled=false;}
 };
 reload.onclick=loadCustomers;void loadCustomers();
}
const expiryLabel=document.createElement('label'),expiry=document.createElement('input');expiryLabel.textContent='Quote valid through (optional) ';expiry.type='date';expiry.max='2200-12-31';expiryLabel.append(expiry);form.append(expiryLabel);function localDate(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}expiry.min=localDate();const extras=document.createElement('div'),extraRows=[];const add=document.createElement('button');add.type='button';add.textContent='Add service or material';form.append(extras,add);add.onclick=()=>{if(extraRows.length>=49)return;const row=document.createElement('fieldset'),inputs={};for(const [key,label,type] of [['description','Description','text'],['quantity','Quantity','number'],['price','Unit price ($)','number']]){const l=document.createElement('label'),i=document.createElement('input');l.textContent=label+' ';i.type=type;i.required=true;if(type==='number'){i.min=key==='quantity'?'0.01':'0';i.max='1000000';i.step='0.01';i.value=key==='quantity'?'1':'0';}else i.maxLength=250;l.append(i);row.append(l);inputs[key]=i;}const remove=document.createElement('button');remove.type='button';remove.textContent='Remove line';remove.onclick=()=>{extraRows.splice(extraRows.indexOf(inputs),1);row.remove();form.oninput();add.disabled=false;};row.append(remove);extraRows.push(inputs);extras.append(row);add.disabled=extraRows.length>=49;form.oninput();};const output=document.createElement('section');output.setAttribute('aria-live','polite');const preview=document.createElement('button');preview.type='submit';preview.textContent='Preview quote';form.append(preview);
const print=document.createElement('button');print.type='button';print.textContent='Print quote';print.disabled=true;let snapshot=null;
const money=c=>(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
function line(parent,tag,value){const e=document.createElement(tag);e.textContent=value;parent.append(e);}
form.oninput=()=>{snapshot=null;print.disabled=true;output.replaceChildren();};
form.onsubmit=e=>{e.preventDefault();expiry.min=localDate();if(!form.reportValidity())return;const items=[fields,...extraRows].map(f=>({description:f.description.value.trim(),quantity:Number(f.quantity.value),price:Math.round(Number(f.price.value)*100)}));if(items.some(i=>!i.description)||!fields.customer.value.trim())return;const subtotal=items.reduce((sum,i)=>sum+Math.round(i.quantity*i.price),0),tax=Number(fields.tax.value),taxCents=Math.round(subtotal*tax/100);if(!Number.isSafeInteger(subtotal+taxCents))return;snapshot={id:crypto.randomUUID(),createdAt:new Date().toISOString(),validThrough:expiry.value||null,customer:fields.customer.value.trim(),...(linkedId?{customerId:linkedId}:{}),items,subtotal,taxCents,total:subtotal+taxCents};output.replaceChildren();render(output,snapshot);print.disabled=false;};
function render(parent,q){if(typeof profile.logo==='string'&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(profile.logo)&&profile.logo.length<=275000){const img=document.createElement('img');img.src=profile.logo;img.alt='Company logo';img.width=100;parent.append(img);}line(parent,'h2',String(profile.name||'Your business'));line(parent,'h3','Service quote');if(q.id)line(parent,'p','Quote reference: Q-'+q.id.toUpperCase());if(q.createdAt)line(parent,'p','Created: '+q.createdAt.slice(0,10));if(q.validThrough)line(parent,'p','Valid through: '+q.validThrough+(q.validThrough<localDate()?' (expired)':''));line(parent,'p','Prepared for: '+q.customer);for(const i of q.items)line(parent,'p',i.description+' — '+i.quantity+' × '+money(i.price)+' = '+money(Math.round(i.quantity*i.price)));line(parent,'p','Subtotal: '+money(q.subtotal));line(parent,'p','Tax: '+money(q.taxCents));line(parent,'h3','Total: '+money(q.total));line(parent,'p','Quote only — not an invoice or payment request.');}
print.onclick=()=>{if(!snapshot)return;const w=window.open('','_blank');if(!w){output.setAttribute('aria-label','Allow popups to print');return;}w.opener=null;w.document.title='Service quote';render(w.document.body,snapshot);w.focus();w.print();};
root.replaceChildren(heading,form,output,print);
if(workspace){const history=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ul'),notice=document.createElement('p'),saveQuote=document.createElement('button');summary.textContent='Saved quotes';notice.setAttribute('role','status');saveQuote.type='button';saveQuote.textContent='Save current quote';saveQuote.disabled=true;const quoteEmpty=document.createElement('p');quoteEmpty.textContent='No saved quotes yet.';quoteEmpty.hidden=true;const quoteFilter=createFinancialFilter('quote',list);history.append(summary,quoteFilter.panel,quoteEmpty,list);const invoiceHistory=document.createElement('details'),invoiceTitle=document.createElement('summary'),invoiceList=document.createElement('ul');invoiceTitle.textContent='Saved invoices';const financialSummary=document.createElement('div');const invoiceEmpty=document.createElement('p');invoiceEmpty.textContent='No saved invoices yet.';invoiceEmpty.hidden=true;const invoiceFilter=createFinancialFilter('invoice',invoiceList);invoiceHistory.append(invoiceTitle,financialSummary,invoiceFilter.panel,invoiceEmpty,invoiceList);root.append(saveQuote,notice,history,invoiceHistory);let records=[],payload={},revision=0,busy=false,conflicted=false;canPrepare=()=>!busy&&!conflicted&&!saveQuote.disabled;const followup=document.createElement('section'),followupHeading=document.createElement('h3'),followupHelp=document.createElement('p'),followupLabel=document.createElement('label'),followupText=document.createElement('textarea'),copyDraft=document.createElement('button'),closeDraft=document.createElement('button'),followupStatus=document.createElement('p');
followup.hidden=true;followupHeading.textContent='Private follow-up draft';followupHelp.textContent='Review the recipient, wording and current records before sending outside BusinessCheck. Drafts are not stored or sent and clear when financial records change or reload.';
followupLabel.textContent='Review and edit message ';followupLabel.style.display='block';followupText.rows=6;followupText.style.cssText='display:block;width:100%;max-width:100%;box-sizing:border-box';followupLabel.append(followupText);
copyDraft.type=closeDraft.type='button';copyDraft.textContent='Copy follow-up draft';closeDraft.textContent='Close follow-up draft';followupStatus.setAttribute('role','status');
followup.append(followupHeading,followupHelp,followupLabel,copyDraft,closeDraft,followupStatus);root.append(followup);
function clearFollowup(){followup.hidden=true;followupText.value='';followupStatus.textContent='';}
closeDraft.onclick=clearFollowup;
copyDraft.onclick=async()=>{if(busy||conflicted||followup.hidden||!followupText.value.trim())return;const value=followupText.value;try{await navigator.clipboard.writeText(value);if(!followup.hidden&&followupText.value===value)followupStatus.textContent='Draft copied for your review. No message sent.';}catch{if(!followup.hidden&&followupText.value===value){followupText.focus();followupText.select();followupStatus.textContent='Copy the selected draft manually. No message sent.';}}};
function addFollowupButton(parent,record,kind){
 const text=financialFollowupDraft(record,kind);if(!text)return;
 const button=document.createElement('button');button.type='button';button.textContent=kind==='invoice'?'Prepare invoice follow-up':'Prepare quote follow-up';
 button.onclick=()=>{if(busy||conflicted||saveQuote.disabled)return;if(!followup.hidden&&followupText.value.trim()&&!confirm('Replace the current unsaved follow-up draft?'))return;followupText.value=text;followupStatus.textContent='';followup.hidden=false;followup.scrollIntoView({block:'start'});followupText.focus({preventScroll:true});};
 parent.append(button);
}
const reload=document.createElement('button');reload.type='button';reload.textContent='Reload saved financial records';reload.onclick=async()=>{if(busy)return;busy=true;saveQuote.disabled=true;reload.disabled=true;try{await load();}finally{busy=false;reload.disabled=false;saveQuote.disabled=conflicted;}};root.append(reload);function showHistory(){clearFollowup();quoteEmpty.hidden=records.length!==0;invoiceEmpty.hidden=Array.isArray(payload.invoices)&&payload.invoices.length!==0;financialSummary.replaceChildren();const issued=(Array.isArray(payload.invoices)?payload.invoices:[]).filter(i=>i.status==='issued');const totals=issued.reduce((a,i)=>{const paid=i.paidCents||0,balance=Math.max(0,i.total-paid);a.invoiced+=i.total;a.received+=paid;a.outstanding+=balance;if(i.dueDate&&i.dueDate<localDate())a.overdue+=balance;return a;},{invoiced:0,received:0,outstanding:0,overdue:0});line(financialSummary,'h3','Invoice overview');for(const [label,value] of [['Issued invoices',totals.invoiced],['Recorded payments',totals.received],['Outstanding balance',totals.outstanding],['Overdue balance',totals.overdue]])line(financialSummary,'p',label+': '+money(value));line(financialSummary,'p','All-time issued invoices only. Drafts and voided invoices excluded. Recorded payments are net of clerical corrections, not verified bank deposits or net profit.');invoiceList.replaceChildren();for(const inv of (Array.isArray(payload.invoices)?payload.invoices:[])){const li=document.createElement('li'),view=document.createElement('button');li.textContent='INV-'+inv.id.toUpperCase()+' · '+inv.customer+' · '+money(inv.total)+' · '+inv.status+' ';view.type='button';view.textContent='View invoice';function renderInvoice(parent){if(typeof profile.logo==='string'&&profile.logo.length<=275000&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(profile.logo)){const img=document.createElement('img');img.src=profile.logo;img.alt='Company logo';img.width=100;parent.append(img);}line(parent,'h2',String(profile.name||'Your business'));line(parent,'h3','Invoice — '+inv.status);if(inv.status==='void')line(parent,'p','VOID — no payment due. Voided on '+inv.voidedAt.slice(0,10)+'.');line(parent,'p','Reference: INV-'+inv.id.toUpperCase());line(parent,'p','Created: '+inv.createdAt.slice(0,10));if(inv.dueDate)line(parent,'p','Payment due: '+inv.dueDate);line(parent,'p','Bill to: '+inv.customer);for(const i of inv.items)line(parent,'p',i.description+' — '+i.quantity+' × '+money(i.price)+' = '+money(Math.round(i.quantity*i.price)));line(parent,'p','Subtotal: '+money(inv.subtotal));line(parent,'p','Tax: '+money(inv.taxCents));line(parent,'h3','Total: '+money(inv.total));line(parent,'p','Recorded payments: '+money(inv.paidCents||0));line(parent,'p','Balance: '+money(inv.status==='void'?0:inv.total-(inv.paidCents||0)));if(inv.status==='draft')line(parent,'p','DRAFT — not issued for payment.');}view.onclick=()=>{snapshot=null;print.disabled=true;output.replaceChildren();renderInvoice(output);};const printInvoice=document.createElement('button');printInvoice.type='button';printInvoice.textContent='Print invoice';printInvoice.onclick=async()=>{const w=window.open('','_blank');if(!w){notice.textContent='Allow popups to print invoices.';return;}w.opener=null;w.document.title='Invoice';const style=w.document.createElement('style');style.textContent='body{font:15px Arial,sans-serif;max-width:760px;margin:40px auto;padding:24px;color:#172b40}h2,h3{color:#205e8a}p{line-height:1.5}@media print{body{margin:0;padding:12mm}}';w.document.head.append(style);renderInvoice(w.document.body);await Promise.allSettled(Array.from(w.document.images,img=>img.decode()));if(!w.closed){w.focus();w.print();}};const due=document.createElement('input');due.type='date';due.setAttribute('aria-label','Invoice payment due date');due.max='2200-12-31';due.value=inv.dueDate||'';const issue=document.createElement('button');issue.type='button';issue.textContent=inv.status==='draft'?'Record invoice as issued':'Update due date';issue.onclick=async()=>{if(busy||conflicted||saveQuote.disabled||!due.reportValidity())return;if(inv.status==='draft'&&!confirm('Record this invoice as issued? This does not send it to the customer.'))return;busy=true;saveQuote.disabled=true;issue.disabled=true;try{const updated={...inv,dueDate:due.value||null,status:inv.status==='draft'?'issued':inv.status,issuedAt:inv.issuedAt||new Date().toISOString()};const nextPayload={...payload,invoices:payload.invoices.map(i=>i.id===inv.id?updated:i)};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);payload=nextPayload;revision=result.revision;showHistory();notice.textContent='Invoice details saved. No message sent.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to update invoice.';}finally{busy=false;saveQuote.disabled=conflicted;issue.disabled=false;}};if(inv.dueDate&&inv.status==='issued'&&inv.dueDate<localDate()&&inv.total>(inv.paidCents||0))li.append(document.createTextNode(' · Overdue '));const payment=document.createElement('input');payment.type='number';payment.min='0.01';payment.step='0.01';payment.max=((inv.total-(inv.paidCents||0))/100).toFixed(2);payment.placeholder='Payment amount';payment.setAttribute('aria-label','Payment amount in dollars');const method=document.createElement('select');method.setAttribute('aria-label','Payment method');for(const [value,label] of [['unspecified','Payment method (optional)'],['cash','Cash'],['check','Check'],['card','Card'],['bank','Bank transfer'],['other','Other']])method.add(new Option(label,value));const recordPayment=document.createElement('button');recordPayment.type='button';recordPayment.textContent='Record payment';recordPayment.disabled=inv.status!=='issued'||inv.total<=(inv.paidCents||0);recordPayment.onclick=async()=>{const cents=Math.round(Number(payment.value)*100);if(busy||conflicted||saveQuote.disabled||inv.status!=='issued'||!payment.reportValidity()||!Number.isSafeInteger(cents)||cents<=0||cents>inv.total-(inv.paidCents||0))return;if(!confirm('Record a received payment of '+money(cents)+'? No money will be collected.'))return;busy=true;saveQuote.disabled=true;recordPayment.disabled=true;try{const payments=Array.isArray(inv.payments)?inv.payments:[];if(payments.length>=200){notice.textContent='Payment history limit reached.';return;}const updated={...inv,paidCents:(inv.paidCents||0)+cents,payments:[...payments,{id:crypto.randomUUID(),amountCents:cents,method:method.value,recordedAt:new Date().toISOString()}]};const nextPayload={...payload,invoices:payload.invoices.map(i=>i.id===inv.id?updated:i)};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);payload=nextPayload;revision=result.revision;showHistory();notice.textContent='Payment recorded.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to record payment.';}finally{busy=false;saveQuote.disabled=conflicted;recordPayment.disabled=false;}};if(inv.status==='issued')li.append(document.createTextNode(inv.total<=(inv.paidCents||0)?' · Paid ':inv.paidCents>0?' · Partially paid ':' · Unpaid '));const ledger=document.createElement('details'),ledgerTitle=document.createElement('summary');const entries=Array.isArray(inv.payments)?inv.payments:[];ledgerTitle.textContent='Payment history ('+entries.length+')';ledger.append(ledgerTitle);if(!entries.length)line(ledger,'p','No individual payments recorded.');for(const entry of entries){const date=new Date(entry.recordedAt),corrections=inv.paymentCorrections||[],corrected=corrections.find(c=>c.paymentId===entry.id);line(ledger,'p',money(entry.amountCents)+' — '+({cash:'Cash',check:'Check',card:'Card',bank:'Bank transfer',other:'Other'}[entry.method]||'Method unspecified')+' — '+(Number.isFinite(date.getTime())?date.toLocaleString():'Date unavailable'));if(corrected){line(ledger,'p','Clerical correction: '+money(-entry.amountCents)+' — recorded '+new Date(corrected.recordedAt).toLocaleString()+'; original UTC reporting month '+date.toISOString().slice(0,7)+'. No refund sent.');}else if(inv.customerId&&inv.status==='issued'&&validCustomerLinkId(entry.id)&&corrections.length<200){const correct=document.createElement('button');correct.type='button';correct.textContent='Correct mistaken payment';correct.onclick=async()=>{if(busy||conflicted||saveQuote.disabled)return;if(!confirm('Correct the full mistaken payment of '+money(entry.amountCents)+'? This changes the original reporting month and reopens the invoice balance. Use only for an incorrectly recorded payment, not to refund money. The original record remains.'))return;busy=true;saveQuote.disabled=true;correct.disabled=true;try{const updated={...inv,paidCents:inv.paidCents-entry.amountCents,paymentCorrections:[...corrections,{id:crypto.randomUUID(),paymentId:entry.id,recordedAt:new Date().toISOString()}]};const nextPayload={...payload,invoices:payload.invoices.map(i=>i.id===inv.id?updated:i)};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);payload=nextPayload;revision=result.revision;showHistory();notice.textContent='Mistaken payment corrected in the records. No money moved.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to correct payment.';}finally{busy=false;saveQuote.disabled=conflicted;correct.disabled=false;}};ledger.append(correct);}}const recorded=paymentAuditEntries(inv).reduce((sum,entry)=>sum+entry.amountCents,0);if(recorded!==(inv.paidCents||0))line(ledger,'p','Recorded entries differ from the stored payment total. Review before relying on this history.');li.append(printInvoice,view);if(inv.status!=='void')li.append(due,issue,payment,method,recordPayment);
if(canVoidInvoice(inv)){const voidButton=document.createElement('button');voidButton.type='button';voidButton.textContent='Void unpaid invoice';voidButton.onclick=async()=>{
 if(busy||conflicted||saveQuote.disabled)return;
 if(!confirm('Void this invoice only if no payment has been received. The original invoice stays in history, its balance is removed, and you can create a replacement draft. No money moves and no message is sent. Continue?'))return;
 busy=true;saveQuote.disabled=true;voidButton.disabled=true;
 try{
  const updated={...inv,status:'void',voidedAt:new Date().toISOString()};
  const nextPayload={...payload,invoices:payload.invoices.map(i=>i.id===inv.id?updated:i)};
  const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);payload=nextPayload;revision=result.revision;showHistory();snapshot=null;print.disabled=true;output.replaceChildren();
  line(output,'p','Invoice voided. No payment due. Use the accepted quote for a replacement draft.');
  notice.textContent='Invoice voided. No money moved or message sent.';
 }catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to void invoice.';}
 finally{busy=false;saveQuote.disabled=conflicted;voidButton.disabled=false;}
};li.append(voidButton);}
li.append(ledger);addFollowupButton(li,inv,'invoice');invoiceList.append(li);}list.replaceChildren();for(const q of records){const li=document.createElement('li'),view=document.createElement('button');li.textContent='Q-'+q.id.toUpperCase()+' · '+q.customer+' · '+money(q.total)+' · '+q.createdAt.slice(0,10)+(q.validThrough?(q.validThrough<localDate()?' · Expired':' · Valid through '+q.validThrough):'')+' ';view.type='button';view.textContent='View saved quote';view.onclick=()=>{snapshot=null;print.disabled=true;output.replaceChildren();render(output,q);snapshot=q;print.disabled=false;};const state=document.createElement('select');state.setAttribute('aria-label','Recorded quote status');for(const value of ['draft','sent','accepted','declined'])state.add(new Option(value[0].toUpperCase()+value.slice(1),value));state.value=['draft','sent','accepted','declined'].includes(q.status)?q.status:'draft';const update=document.createElement('button');update.type='button';update.textContent='Record status';const linkedConverted=!!q.customerId&&(payload.invoices||[]).some(i=>i.quoteId===q.id);state.disabled=update.disabled=linkedConverted;update.onclick=async()=>{if(busy||conflicted||saveQuote.disabled||linkedConverted)return;if(state.value==='accepted'&&q.validThrough&&q.validThrough<localDate()&&!confirm('This quote has expired. Record acceptance anyway?'))return;busy=true;saveQuote.disabled=true;update.disabled=true;const updated={...q,status:state.value,statusUpdatedAt:new Date().toISOString()};try{const next=records.map(item=>item.id===q.id?updated:item),nextPayload={...payload,quotes:next};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;if(snapshot?.id===q.id)snapshot=updated;showHistory();notice.textContent='Quote status recorded manually.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to update quote status.';}finally{busy=false;saveQuote.disabled=conflicted;update.disabled=false;}};const convert=document.createElement('button');convert.type='button';convert.textContent='Create invoice draft';convert.disabled=q.status!=='accepted'||(Array.isArray(payload.invoices)&&payload.invoices.some(i=>i.quoteId===q.id&&i.status!=='void'));convert.onclick=async()=>{if(busy||conflicted||saveQuote.disabled||q.status!=='accepted')return;const invoices=Array.isArray(payload.invoices)?payload.invoices:[];if(invoices.some(i=>i.quoteId===q.id&&i.status!=='void')||invoices.length>=100)return;busy=true;saveQuote.disabled=true;convert.disabled=true;try{const invoice={id:crypto.randomUUID(),quoteId:q.id,createdAt:new Date().toISOString(),customer:q.customer,...(q.customerId?{customerId:q.customerId}:{}),items:q.items,subtotal:q.subtotal,taxCents:q.taxCents,total:q.total,status:'draft',paidCents:0};const nextPayload={...payload,invoices:[...invoices,invoice]};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);payload=nextPayload;revision=result.revision;showHistory();notice.textContent='Invoice draft created. No payment requested or message sent.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to create invoice.';convert.disabled=false;}finally{busy=false;saveQuote.disabled=conflicted;}};li.append(view,state,update,convert);addFollowupButton(li,q,'quote');
if(typeof onPrepareJob==='function'&&q.status==='accepted'){
 const draft=jobDraftFromAcceptedQuote(q);
 const prepare=document.createElement('button');prepare.type='button';prepare.textContent='Prepare job from quote';prepare.disabled=!draft;
 prepare.onclick=()=>{if(busy||conflicted||saveQuote.disabled||!draft)return;
  const result=onPrepareJob(draft);
  if(result==='prepared')notice.textContent='Service title copied to an unsaved job draft. Review before scheduling.';
  else if(result==='unavailable')notice.textContent='Job scheduling is unavailable or still loading. Refresh the schedule and try again.';
 };
 li.append(prepare);
}
list.append(li);}quoteFilter.refresh(records);invoiceFilter.refresh(Array.isArray(payload.invoices)?payload.invoices:[]);}async function load(){clearFollowup();conflicted=true;quoteEmpty.hidden=true;invoiceEmpty.hidden=true;try{const doc=await customerDocument(workspace,'drafts');if(!doc.payload||typeof doc.payload!=='object'||Array.isArray(doc.payload))throw Error('Invalid drafts');payload=doc.payload;revision=doc.revision;if(!validFinancialPayload(payload))throw Error('Invalid financial records');for(const key of ['quotes','invoices'])if(payload[key]!==undefined&&(!Array.isArray(payload[key])||!payload[key].every(validFinancialRecord)||new Set(payload[key].map(q=>q.id)).size!==payload[key].length))throw Error('Invalid financial records');records=payload.quotes||[];}catch(error){if(error.status!==404){notice.textContent='Unable to load or validate financial records. Saving is disabled to protect existing data.';return;}payload={};records=[];revision=0;}showHistory();conflicted=false;saveQuote.disabled=false;notice.textContent='Saved financial records loaded.';}saveQuote.onclick=async()=>{if(busy||conflicted||saveQuote.disabled||!snapshot)return;if(records.some(q=>q.id===snapshot.id)){notice.textContent='This quote is already saved.';return;}if(records.length>=100){notice.textContent='Quote storage limit reached.';return;}busy=true;saveQuote.disabled=true;const q={...snapshot,status:'draft'};try{const next=[...records,q],nextPayload={...payload,quotes:next};const result=await saveCustomerDocument(workspace,'drafts',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;showHistory();notice.textContent='Quote saved.';}catch(error){if(error.status===409)conflicted=true;notice.textContent=error.status===409?'Drafts changed elsewhere. Reload before saving.':'Unable to save quote.';}finally{busy=false;saveQuote.disabled=conflicted;}};void load();}
 return {
  prepareEstimateDraft(draft){
   if(!root.isConnected||!canPrepare()||!validEstimateQuoteDraft(draft))return 'unavailable';
   const entered=!!(snapshot||linkedId||fields.customer.value||fields.description.value||Number(fields.price.value)||Number(fields.tax.value)||fields.quantity.value!=='1'||expiry.value||extraRows.length);
   if(entered&&!window.confirm('Replace the current quote entry with the proposed estimate price? Saved quotes will not change.'))return 'cancelled';
   clearCustomerSelection();fields.customer.value='';fields.description.value='';fields.quantity.value='1';fields.price.value=(draft.priceCents/100).toFixed(2);
   fields.tax.value='';expiry.value='';extraRows.length=0;extras.replaceChildren();add.disabled=false;form.oninput();
   return 'prepared';
  },
  prepareCustomerDraft(id){return prepareSavedCustomer(id);},
  focusServiceDraft(){if(root.isConnected)fields.description.focus({preventScroll:true});},
  focusDraft(){if(root.isConnected)fields.customer.focus({preventScroll:true});}
 };
}
