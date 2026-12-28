import {validDay,customerServiceCategory,customerServiceDateCounts,customerServiceDraft} from './growth-engine.js';
export {customerServiceCategory,customerServiceDateCounts};
import {validCustomerPayload} from './server-preparation/customer-validation.js';
import {validCustomerLinkId} from './server-preparation/financial-validation.js';
import {customerRequest,customerDocument,saveCustomerDocument} from './customer-api.js';
// Fixed local templates. They contain placeholders only and never accept
// customer identifiers, contact details or free-text notes as input.
export function localCustomerFollowup(status){
 const greeting='Hi [customer name], ';
 const signoff=' Thank you, [business name].';
 switch(status){
  case 'prospective':return greeting+'I wanted to follow up on your interest in [service]. Do you have any questions, or would you like to discuss the next step?'+signoff;
  case 'active':return greeting+'I wanted to check in about [service or previous conversation]. Is there anything you need help with? Please let us know what timing works for you.'+signoff;
  case 'inactive':return greeting+'It has been a while since we last connected. If you need help with [service] again, we would be happy to discuss your needs. No pressure.'+signoff;
  case 'former':return greeting+'I wanted to check whether there is anything we can help with regarding [service]. If you would rather not receive follow-ups, please let us know.'+signoff;
  default:return greeting+'I wanted to check in about [service or previous conversation]. Please let us know if we can help.'+signoff;
 }
}
export function localReactivationCampaign(records){
 if(!Array.isArray(records)||!records.some(record=>record?.status==='inactive'))return null;
 return 'Subject: Checking in from [business name]\n\n'+localCustomerFollowup('inactive');
}
const localDraftNotice='Local template — no AI provider used. Replace placeholders, verify details and contact consent before sending. Nothing has been sent.';
const aiDraftNotice='AI draft — review accuracy, replace placeholders and verify contact consent before sending. Nothing has been sent.';
function unavailableDraftNotice(error){
 return (error?.status===429?'AI allowance reached.':error?.status===503?'Customer AI is not enabled.':'AI draft unavailable.')+' Local template retained; no message sent.';
}
export function mountCustomerManager(root,workspace,{onPrepareQuote,onPrepareJob}={}){
 const heading=document.createElement('h2');heading.textContent='Customers';
 const status=document.createElement('p');status.setAttribute('role','status');
 const form=document.createElement('form'),fields={};
 for(const [key,title,type,max] of [['name','Customer name','text',120],['email','Email','email',254],['phone','Phone','tel',40],['service','Service','text',200],['notes','Notes','text',1000]]){
  const label=document.createElement('label'),input=document.createElement('input');label.textContent=title+' ';label.style.display='block';input.type=type;input.maxLength=max;input.required=key==='name';label.append(input);form.append(label);fields[key]=input;
 }
 for(const [key,title] of [['lastService','Last service date'],['nextService','Next scheduled service'],['followUp','Follow-up date']]){const label=document.createElement('label'),input=document.createElement('input');label.textContent=title+' ';label.style.display='block';input.type='date';input.min='1900-01-01';input.max='2200-12-31';label.append(input);form.append(label);fields[key]=input;}const statuses=['prospective','active','inactive','former'];const stateLabel=document.createElement('label'),stateInput=document.createElement('select');stateLabel.textContent='Customer status ';for(const value of statuses)stateInput.add(new Option(value[0].toUpperCase()+value.slice(1),value));stateInput.value='active';stateLabel.append(stateInput);form.append(stateLabel);fields.status=stateInput;const save=document.createElement('button');save.type='submit';save.textContent='Add customer';save.disabled=true;form.append(save);
 const search=document.createElement('input');search.type='search';search.placeholder='Search customers';search.setAttribute('aria-label','Search customers');
 const filter=document.createElement('select');filter.setAttribute('aria-label','Filter by customer status');filter.add(new Option('All statuses',''));for(const value of statuses)filter.add(new Option(value[0].toUpperCase()+value.slice(1),value));const dueOnly=document.createElement('input');dueOnly.type='checkbox';const dueLabel=document.createElement('label');dueLabel.append(dueOnly,document.createTextNode(' Show due follow-ups only'));const dueSummary=document.createElement('p');
 const scheduleFilter=document.createElement('select');scheduleFilter.setAttribute('aria-label','Filter by recorded next service date');
 for(const [value,label] of [['','All next service dates'],['past','Past recorded date — review'],['today','Recorded for today'],['soon','Next seven days'],['later','Later than seven days'],['missing','No next service date'],['invalid','Invalid recorded date']])scheduleFilter.add(new Option(label,value));
 const scheduleSummary=document.createElement('p'),scheduleHelp=document.createElement('p');
 scheduleHelp.textContent='Next service dates refer to active or prospective customer records only. A past date needs review; it does not prove a missed service or a scheduled job.';
 const campaign=document.createElement('button');campaign.type='button';campaign.textContent='Draft inactive customer campaign';
 const campaignOutput=document.createElement('textarea');campaignOutput.rows=6;campaignOutput.readOnly=true;campaignOutput.hidden=true;campaignOutput.setAttribute('aria-label','Reactivation campaign draft');
 const campaignNotice=document.createElement('p');campaignNotice.hidden=true;campaignNotice.setAttribute('role','status');
 const campaignCopy=document.createElement('button');campaignCopy.type='button';campaignCopy.textContent='Copy campaign';campaignCopy.hidden=true;
 const campaignAI=document.createElement('button');campaignAI.type='button';campaignAI.textContent='Customize campaign with AI';campaignAI.hidden=true;
 let campaignGeneration=0;
 function clearCampaign(){++campaignGeneration;campaignOutput.value='';campaignOutput.hidden=campaignCopy.hidden=campaignAI.hidden=campaignNotice.hidden=true;campaignAI.disabled=false;}
 campaignCopy.onclick=async()=>{try{await navigator.clipboard.writeText(campaignOutput.value);status.textContent='Campaign copied.';}catch{campaignOutput.focus();campaignOutput.select();}};
 campaign.onclick=()=>{if(!ready||loading||busy)return;clearCampaign();const template=localReactivationCampaign(records);if(!template){status.textContent='No inactive customers found.';return;}campaignOutput.value=template;campaignNotice.textContent=localDraftNotice;campaignOutput.hidden=campaignCopy.hidden=campaignAI.hidden=campaignNotice.hidden=false;};
 campaignAI.onclick=async()=>{
  if(!ready||loading||busy||campaignAI.disabled||campaignOutput.hidden||!localReactivationCampaign(records))return;
  const ticket=++campaignGeneration;campaignAI.disabled=true;campaignNotice.textContent='Requesting optional AI draft. Local template remains available.';
  try{
   const result=await customerRequest('chat',{method:'POST',body:{workspace,message:'Write one reusable, concise reactivation email for inactive customers of a small service business. Include a subject and body, placeholders for customer name and company name, a low-pressure call to action, and no invented discounts or claims. Return only the draft.',history:[],useBusinessProfile:false,webSearch:false}});
   if(typeof result.response!=='string'||!result.response.trim())throw Error('Missing draft');
   if(ticket!==campaignGeneration||!root.isConnected)return;
   campaignOutput.value=result.response;campaignNotice.textContent=aiDraftNotice;
  }catch(error){if(ticket===campaignGeneration&&root.isConnected){campaignOutput.value=localReactivationCampaign(records)||'';campaignNotice.textContent=unavailableDraftNotice(error);}}
  finally{if(ticket===campaignGeneration)campaignAI.disabled=false;}
 };
 const counts=document.createElement('p');const list=document.createElement('ul');root.replaceChildren(heading,status,counts,dueSummary,scheduleSummary,scheduleHelp,search,filter,scheduleFilter,dueLabel,campaign,campaignNotice,campaignOutput,campaignCopy,campaignAI,list,form);
 const analytics=document.createElement('details');const analyticsTitle=document.createElement('summary');analyticsTitle.textContent='Customer health overview';const analyticsBody=document.createElement('div');analytics.append(analyticsTitle,analyticsBody);root.insertBefore(analytics,search);let records=[],revision=0,payload={},ready=false,busy=false,editing=null;const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel edit';cancel.hidden=true;form.append(cancel);function resetEdit(){editing=null;form.reset();stateInput.value='active';save.textContent='Add customer';cancel.hidden=true;}cancel.onclick=()=>{if(!busy)resetEdit();};
 function today(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}function isDue(r){return validDay(r.followUp)&&r.followUp<=today();}function render(){clearCampaign();const day=today(),schedule=ready?customerServiceDateCounts(records,day):null;scheduleSummary.textContent=schedule?schedule.past+' past recorded next service dates; '+schedule.today+' today; '+schedule.soon+' in the next seven days; '+schedule.later+' later; '+schedule.missing+' missing; '+schedule.invalid+' invalid.':'Next service dates unavailable.';const active=records.filter(r=>!statuses.includes(r.status)||r.status==='active').length,inactive=records.filter(r=>r.status==='inactive').length,former=records.filter(r=>r.status==='former').length,due=records.filter(isDue).length;analyticsBody.replaceChildren();for(const [label,value] of [['Total customer records',records.length],['Active customers',active],['Inactive customers',inactive],['Former customers',former],['Follow-ups due',due],['Active share of established customers',active+inactive+former?(100*active/(active+inactive+former)).toFixed(1)+'%':'Not available']]){const p=document.createElement('p');p.textContent=label+': '+value;analyticsBody.append(p);}const hint=document.createElement('p');hint.textContent=due?'Prioritize due follow-ups.':inactive?'Consider a reactivation campaign.':'Keep customer records and service dates current.';analyticsBody.append(hint);dueSummary.textContent=records.filter(isDue).length+' follow-ups due';const q=search.value.trim().toLowerCase();list.replaceChildren();counts.textContent=statuses.map(value=>value+': '+records.filter(r=>(statuses.includes(r.status)?r.status:'active')===value).length).join(' · ');for(const record of records){const state=statuses.includes(record.status)?record.status:'active';if(filter.value&&filter.value!==state)continue;if(scheduleFilter.value&&customerServiceCategory(record,day)!==scheduleFilter.value)continue;if(dueOnly.checked&&!isDue(record))continue;if(![record.name,record.email,record.phone,record.service].some(v=>String(v||'').toLowerCase().includes(q)))continue;const li=document.createElement('li');li.textContent=[record.name,state,record.service,record.phone,record.email,record.lastService?'Last service: '+record.lastService:'',record.nextService?'Next service: '+record.nextService:'',record.followUp?'Follow-up: '+record.followUp+(isDue(record)?' (due)':''):''].filter(Boolean).join(' · ');const edit=document.createElement('button'),remove=document.createElement('button');edit.type=remove.type='button';edit.textContent='Edit';remove.textContent='Delete';edit.onclick=()=>{if(busy||loading||!ready)return;editing=record.id;for(const [key,input] of Object.entries(fields))input.value=typeof record[key]==='string'?record[key]:'';stateInput.value=state;save.textContent='Save changes';cancel.hidden=false;fields.name.focus();};remove.onclick=async()=>{if(busy||loading||!ready||!confirm('Delete this customer record?'))return;busy=true;save.disabled=true;try{const next=records.filter(r=>r.id!==record.id);const nextPayload={...payload,records:next};const result=await saveCustomerDocument(workspace,'customers',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;if(editing===record.id)resetEdit();render();status.textContent='Customer deleted.';}catch(error){status.textContent=error.status===409?'Customer list changed elsewhere. Reload before saving.':'Unable to delete customer.';}finally{busy=false;save.disabled=false;}};const draft=document.createElement('button');draft.type='button';draft.textContent='Draft follow-up';
 draft.onclick=()=>{
  if(draft.disabled||busy||loading||!ready)return;
  draft.disabled=true;
  const output=document.createElement('textarea');output.rows=5;output.readOnly=true;output.setAttribute('aria-label','Follow-up draft');output.value=localCustomerFollowup(record.status);
  const notice=document.createElement('p');notice.setAttribute('role','status');notice.textContent=localDraftNotice;
  const copy=document.createElement('button');copy.type='button';copy.textContent='Copy draft';
  const customize=document.createElement('button');customize.type='button';customize.textContent='Customize follow-up with AI';
  const close=document.createElement('button');close.type='button';close.textContent='Close draft';
  const panel=document.createElement('div');panel.append(notice,output,copy,customize,close);li.append(panel);
  close.onclick=()=>{panel.remove();draft.disabled=false;};
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(output.value);status.textContent='Draft copied.';}catch{output.focus();output.select();status.textContent='Select and copy the draft manually.';}};
  customize.onclick=async()=>{
   if(customize.disabled||!panel.isConnected||busy||loading||!ready)return;
   customize.disabled=true;notice.textContent='Requesting optional AI draft. Local template remains available.';
   try{
    const result=await customerRequest('chat',{method:'POST',body:{workspace,message:'Draft a concise, friendly customer follow-up for a small service business. Customer status: '+(statuses.includes(record.status)?record.status:'unspecified')+'. Use placeholders for customer name, company name and service. Do not invent dates, discounts, commitments or facts. Return only the draft.',history:[],useBusinessProfile:false,webSearch:false}});
    if(typeof result.response!=='string'||!result.response.trim())throw Error('Missing draft');
    if(!panel.isConnected)return;
    output.value=result.response;notice.textContent=aiDraftNotice;
   }catch(error){if(panel.isConnected){output.value=localCustomerFollowup(record.status);notice.textContent=unavailableDraftNotice(error);}}
   finally{if(panel.isConnected)customize.disabled=false;}
  };
 };
 const history=document.createElement('details'),historyTitle=document.createElement('summary');historyTitle.textContent='Communication history';history.append(historyTitle);const entries=Array.isArray(record.communications)?record.communications:[];for(const entry of entries.slice(-30).reverse()){const p=document.createElement('p');p.textContent=[entry.date,entry.channel,entry.note].filter(Boolean).join(' · ');history.append(p);}const channel=document.createElement('select');channel.setAttribute('aria-label','Communication channel');for(const value of ['Phone','Email','Text','In person','Other'])channel.add(new Option(value,value));const note=document.createElement('textarea');note.maxLength=300;note.rows=2;note.placeholder='Record an actual customer contact';note.setAttribute('aria-label','Communication note');const log=document.createElement('button');log.type='button';log.textContent='Log contact';log.onclick=async()=>{if(busy||loading||!ready||!note.value.trim())return;const current=records.find(r=>r.id===record.id);if(!current)return;const old=Array.isArray(current.communications)?current.communications:[];if(old.length>=30){status.textContent='Communication history limit reached for this customer.';return;}busy=true;save.disabled=true;log.disabled=true;try{const updated={...current,communications:[...old,{date:today(),channel:channel.value,note:note.value.trim()}],updatedAt:new Date().toISOString()};const next=records.map(r=>r.id===record.id?updated:r);const nextPayload={...payload,records:next};const result=await saveCustomerDocument(workspace,'customers',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;render();status.textContent='Contact recorded.';}catch(error){status.textContent=error.status===409?'Customer list changed elsewhere. Reload before saving.':'Unable to record contact.';}finally{busy=false;save.disabled=false;log.disabled=false;}};history.append(channel,note,log);li.append(document.createTextNode(' '),edit,remove,draft);
 if(typeof onPrepareQuote==='function'){
  const quote=document.createElement('button');quote.type='button';quote.textContent='Prepare customer quote';quote.disabled=!validCustomerLinkId(record.id);
  quote.onclick=async()=>{
   if(quote.disabled||busy||loading||!ready||!li.isConnected||!records.some(r=>r.id===record.id))return;
   quote.disabled=true;
   try{
    const result=await onPrepareQuote(record.id);
    if(!root.isConnected)return;
    if(result==='prepared')status.textContent='Saved customer selected in the unsaved quote.';
    else if(result==='unavailable')status.textContent='Customer or quote not available. Reload the records and try again.';
   }catch{if(root.isConnected)status.textContent='Unable to prepare the quote.';}
   finally{if(li.isConnected)quote.disabled=false;}
  };
  li.append(quote);
 }
 if(typeof onPrepareJob==='function'){
  const prepare=document.createElement('button');prepare.type='button';prepare.textContent='Prepare service job';
  prepare.disabled=!customerServiceDraft(record,day);
  prepare.onclick=()=>{
   if(prepare.disabled||busy||loading||!ready||!li.isConnected)return;
   const current=records.find(r=>r.id===record.id),draft=customerServiceDraft(current,today());
   if(!draft)return;
   const result=onPrepareJob(draft);
   if(result==='prepared')status.textContent='Service copied into an unsaved job draft. No job scheduled.';
   else if(result==='unavailable')status.textContent='Job preparation unavailable. Refresh the schedule and try again.';
  };
  li.append(prepare);
 }
 li.append(history);list.append(li);}if(!list.children.length){const li=document.createElement('li');li.textContent='No matching customers.';list.append(li);}}
 search.oninput=render;filter.onchange=scheduleFilter.onchange=render;dueOnly.onchange=render;
 async function load(){try{const doc=await customerDocument(workspace,'customers');if(!validCustomerPayload(doc.payload))throw Error('Unsupported customer format');payload=doc.payload;records=payload.records;revision=doc.revision;}catch(error){if(error.status!==404){ready=false;save.disabled=true;status.textContent='Unable to load customers. Existing records have not been changed; reload or contact support.';return;}}ready=true;save.disabled=false;render();status.textContent=records.length+(records.length===1?' customer':' customers');}
 form.onsubmit=async event=>{event.preventDefault();if(!ready||busy||loading||!fields.name.value.trim())return;if(!editing&&records.length>=500){status.textContent='Workspace customer limit reached.';return;}busy=true;save.disabled=true;for(const input of Object.values(fields))input.disabled=true;try{const previous=editing?records.find(r=>r.id===editing):null;if(editing&&!previous)throw Error('Missing customer');const record={...(previous||{id:crypto.randomUUID(),createdAt:new Date().toISOString()}),updatedAt:new Date().toISOString(),...Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.value.trim()]))};const next=editing?records.map(r=>r.id===editing?record:r):[...records,record];const nextPayload={...payload,records:next};const result=await saveCustomerDocument(workspace,'customers',nextPayload,revision);records=next;payload=nextPayload;revision=result.revision;resetEdit();render();status.textContent='Customer saved.';}catch(error){status.textContent=error.status===409?'Customer list changed elsewhere. Reload before saving.':'Unable to save customer.';}finally{busy=false;save.disabled=false;for(const input of Object.values(fields))input.disabled=false;}};
 const reload=document.createElement('button');reload.type='button';reload.textContent='Reload customer records';root.insertBefore(reload,search);
 reload.onclick=async()=>{if(busy||loading)return;if(!confirm('Reload customer records? Unsaved form changes will be discarded.'))return;busy=true;ready=false;save.disabled=reload.disabled=true;resetEdit();records=[];payload={};revision=0;clearCampaign();list.replaceChildren();status.textContent='Reloading customers…';try{await load();}finally{busy=false;reload.disabled=false;}};
 let syncPending=false,loading=true;
 async function refreshSynced(){
  if(!root.isConnected||loading||busy||editing||Object.values(fields).some(input=>input!==stateInput&&input.value.trim())||stateInput.value!=='active'){if(root.isConnected){syncPending=true;status.textContent='CRM updated. Reload customer records after finishing your edits.';}return;}
  syncPending=false;loading=true;reload.disabled=true;save.disabled=true;
  try{const doc=await customerDocument(workspace,'customers');if(!root.isConnected)return;if(!validCustomerPayload(doc.payload)){ready=false;throw Error('Unsupported customer records');}payload=doc.payload;records=payload.records;revision=doc.revision;ready=true;render();status.textContent='Customer records synchronized.';}
  catch{if(root.isConnected){ready=false;status.textContent='Unable to synchronize customers. Existing records have not been changed; reload or contact support.';}}
  finally{loading=false;reload.disabled=false;save.disabled=!ready;}
 }
 const syncListener=event=>{if(event.detail?.workspace===workspace&&root.isConnected)void refreshSynced();};
 root.addEventListener('bc:customers-synced',syncListener);
 reload.disabled=true;void load().finally(()=>{loading=false;reload.disabled=false;if(syncPending&&root.isConnected)void refreshSynced();});
}

