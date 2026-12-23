import {leadFollowUpDueAt,leadFollowUpDraft} from './lead-followups.js';
import {customerRequest,customerDocument,saveCustomerDocument} from './customer-api.js';
import {prepareLeadCustomer} from './lead-customer-conversion.js';
import {mountLeadEmailSettings} from './lead-email-manager.js';
const statuses=['new','contacted','quoted','won','closed'];
const labels={new:'New',contacted:'Contacted',quoted:'Quoted',won:'Won',closed:'Closed'};
export function mountWebsiteLeads(root,workspace){
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const button=text=>{const b=el('button',text);b.type='button';return b;};
 const field=(title,input)=>{const l=el('label',title);l.style.display='block';l.style.margin='10px 0';input.style.display='block';input.style.width='100%';input.style.boxSizing='border-box';l.append(input);return l;};
 const api=(query={},options)=>customerRequest('website-leads?'+new URLSearchParams({workspace,...query}),options);
 const pagePanel=el('details'),inboxPanel=el('details'),form=el('form'),pageNotice=el('p'),inboxNotice=el('p'),publicLink=el('a'),refreshPage=button('Reload saved settings'),save=el('button','Save quote page');
 pagePanel.append(el('summary','Quote page settings'));inboxPanel.append(el('summary','Private lead inbox'));pageNotice.setAttribute('role','status');inboxNotice.setAttribute('role','status');
 const defs=[['slug','Page address (lowercase letters, numbers and hyphens)','text',80],['businessName','Public business name','text',120],['serviceSummary','Services offered','textarea',500],['serviceArea','Service area','text',160],['phone','Public phone (optional)','tel',30],['trustStatement','Verified credibility statement (optional)','textarea',300],['privacyUrl','Public HTTPS privacy policy URL','url',500]];
 const inputs={};
 for(const [key,title,type,max] of defs){const input=el(type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type;else input.rows=3;input.maxLength=max;input.required=['slug','businessName'].includes(key);input.autocomplete='off';if(key==='slug'){input.minLength=3;input.pattern='[a-z0-9][a-z0-9\\-]{1,78}[a-z0-9]';}inputs[key]=input;form.append(field(title,input));}
 const enabled=el('input');enabled.type='checkbox';const enabledLabel=el('label');enabledLabel.append(enabled,document.createTextNode(' Publish this page and accept quote requests'));
 save.type='submit';publicLink.hidden=true;publicLink.target='_blank';publicLink.rel='noopener noreferrer';form.append(enabledLabel,el('p','Only enter information you want to make public. Use truthful claims and a privacy policy that covers this form. Publishing is optional.'),save);
 pagePanel.append(el('p','Create a shareable, mobile-friendly quote page. Your private profile is not published automatically.'),refreshPage,form,pageNotice,publicLink);
 const filter=el('select');filter.setAttribute('aria-label','Filter leads by status');filter.add(new Option('All statuses',''));for(const s of statuses)filter.add(new Option(labels[s],s));
 const refresh=button('Refresh leads'),list=el('div'),dueOnly=el('input'),dueLabel=el('label');dueOnly.type='checkbox';dueLabel.append(dueOnly,document.createTextNode(' Show due follow-ups only'));
 inboxPanel.append(el('p','Requests are private to this workspace. Contact leads only about their requested service unless they separately consent to marketing.'),field('Lead status',filter),dueLabel,el('p','Suggested reminders: new requests now, contacted leads after 48 hours, quoted leads after 72 hours. Timing uses the last saved status or recorded follow-up. Automatic email follow-ups are optional and require separate customer consent. Check the automation history before contacting a lead.'),refresh,inboxNotice,list);
 const emailPanel=el('div');mountLeadEmailSettings(emailPanel,workspace);
 root.replaceChildren(el('h2','Website leads'),pagePanel,emailPanel,inboxPanel);
 let revision=0,ready=false,pageBusy=false,publicEnabled=false,ownerMayPublish=false,pageLoaded=false,inboxLoaded=false,inboxTicket=0,inboxBusy=false,dirty=false;
 const live=()=>root.isConnected;
 function controls(){for(const input of Object.values(inputs))input.disabled=!ready||pageBusy;enabled.disabled=!ready||pageBusy||((!publicEnabled||!ownerMayPublish)&&!enabled.checked);save.disabled=!ready||pageBusy;refreshPage.disabled=pageBusy;}
 function link(page){publicLink.hidden=true;publicLink.removeAttribute('href');if(publicEnabled&&page?.enabled&&/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(page.slug)){publicLink.href='/quote/'+page.slug;publicLink.textContent='Open published quote page';publicLink.hidden=false;}}
 function pageError(error){return error.status===409?'Settings changed elsewhere or this page address is taken. Reload before editing again.':error.status===503?'Quote page service is not configured or is temporarily unavailable.':'Unable to load or save quote page settings.';}
 async function loadPage(){
  if(pageBusy)return;if(dirty&&!confirm('Discard unsaved quote page changes?'))return;
  pageBusy=true;ready=false;controls();pageNotice.textContent='Loading saved settings…';link(null);
  try{const data=await api({view:'page'});if(!live())return;
   const p=data.page;publicEnabled=data.publicIntakeEnabled===true;ownerMayPublish=data.ownerMayPublish===true;revision=p?.revision??0;
   const keys={slug:'slug',businessName:'business_name',serviceSummary:'service_summary',serviceArea:'service_area',phone:'phone',trustStatement:'trust_statement',privacyUrl:'privacy_url'};
   for(const [key,col] of Object.entries(keys))inputs[key].value=typeof p?.[col]==='string'?p[col]:'';
   enabled.checked=p?.enabled===1;inputs.privacyUrl.required=enabled.checked;ready=true;dirty=false;pageLoaded=true;link(p);
   pageNotice.textContent=publicEnabled?(ownerMayPublish?'Ready. Saving does not publish unless you opt in.':'Only the workspace owner may publish. You can save an unpublished draft.'):'Public intake is disabled by the platform. You can save an unpublished draft.';
  }catch(error){if(live())pageNotice.textContent=pageError(error);}finally{pageBusy=false;if(live())controls();}
 }
 form.addEventListener('input',()=>{dirty=true;inputs.privacyUrl.required=enabled.checked;controls();});
 form.onsubmit=async event=>{
  event.preventDefault();if(!ready||pageBusy)return;
  const body={revision,enabled:enabled.checked};for(const [key,input] of Object.entries(inputs))body[key]=input.value.trim();
  if(body.enabled&&!publicEnabled){pageNotice.textContent='Public intake is disabled. Uncheck publishing to save a draft.';return;}
  if(body.enabled&&!ownerMayPublish){pageNotice.textContent='Only the workspace owner may publish. Uncheck publishing to save an unpublished draft.';return;}
  if(body.enabled){if(!confirm('Publish these details publicly and accept quote requests?'))return;body.publishConfirmation='PUBLISH QUOTE PAGE';}
  pageBusy=true;controls();pageNotice.textContent='Saving…';
  try{const result=await api({}, {method:'PUT',body});if(!live())return;revision=result.revision;dirty=false;link({slug:body.slug,enabled:body.enabled});pageNotice.textContent=body.enabled?'Saved and published. Test your public page before sharing.':'Saved as unpublished.';}
  catch(error){if(live()){pageNotice.textContent=pageError(error);if(error.status===409){ready=false;dirty=false;link(null);}}}
  finally{pageBusy=false;if(live())controls();}
 };
 refreshPage.onclick=loadPage;pagePanel.ontoggle=()=>{if(pagePanel.open&&!pageLoaded&&!pageBusy)void loadPage();};
 function renderLeads(data,ticket){
  list.replaceChildren();
  if(!Array.isArray(data.leads))throw Error('Invalid inbox response');
  inboxNotice.textContent=data.truncated?(dueOnly.checked?'Showing up to 200 due leads, oldest activity first.':'Showing the latest 200 matching leads.')+' Refine the status filter to view other leads.':data.leads.length+(dueOnly.checked?' due follow-up(s).':' matching lead(s).');
  if(!data.leads.length){list.append(el('p','No matching quote requests yet.'));return;}
  for(const lead of data.leads){
   const card=el('article');card.style.cssText='border:1px solid #cbd5e1;border-radius:10px;padding:14px;margin:10px 0;overflow-wrap:anywhere;';
   const heading=el('h3',String(lead.name??''));const desc=el('p',String(lead.service_request??''));desc.style.whiteSpace='pre-wrap';
   const date=new Date(Number(lead.created_at)*1000);
   card.append(heading,el('p','Received: '+(Number.isFinite(date.getTime())?date.toLocaleString():'Unknown')),desc,el('p','Preferred contact: '+(lead.preferred_contact==='email'?'Email':'Phone')));
   if(/^\+[1-9]\d{6,14}$/.test(lead.phone??'')){const a=el('a',lead.phone);a.href='tel:'+lead.phone;card.append(a,el('p'));}
   if(typeof lead.email==='string'&&lead.email){card.append(el('p','Email: '+lead.email));}
   const dueAt=leadFollowUpDueAt(lead),followPanel=el('details');followPanel.append(el('summary','Follow-up reminder'));
   if(dueAt!==null){
    const due=dueAt<=Math.floor(Date.now()/1000);
    followPanel.append(el('p',due?'Follow-up due now':'Suggested follow-up: '+new Date(dueAt*1000).toLocaleString()));
    const draft=el('textarea'),copy=button('Copy message draft'),draftNotice=el('p');draft.rows=4;draft.value=leadFollowUpDraft(lead);draft.setAttribute('aria-label','Editable follow-up message');draft.style.width='100%';draftNotice.setAttribute('role','status');
    copy.onclick=async()=>{if(!live())return;try{await navigator.clipboard.writeText(draft.value);draftNotice.textContent='Draft copied. Review before sending.';}catch{draft.focus();draft.select();draftNotice.textContent='Select and copy the message manually.';}};
    followPanel.append(draft,copy,draftNotice,el('p','Use only for the original quote request. Do not treat request consent as marketing consent.'));
   }else followPanel.append(el('p','No reminder for this lead status.'));
   const status=el('select');status.setAttribute('aria-label','Status for '+String(lead.name??'lead'));for(const s of statuses)status.add(new Option(labels[s],s));status.value=lead.status;
   const update=button('Save status'),remove=button('Delete lead'),notice=el('p');notice.setAttribute('role','status');let busy=false;
   async function mutate(method,body){
    if(busy||inboxBusy||ticket!==inboxTicket||!live())return;
    busy=true;inboxBusy=true;dueOnly.disabled=filter.disabled=refresh.disabled=true;status.disabled=update.disabled=remove.disabled=true;notice.textContent='Saving…';
    try{await api({id:lead.id,...(method==='DELETE'?{revision:lead.revision}:{})},{method,body});if(live()&&ticket===inboxTicket)notice.textContent='Saved.';}
    catch(error){if(live()&&ticket===inboxTicket)inboxNotice.textContent=error.status===409?'Lead changed elsewhere. Reloading is required.':'Could not save lead changes.';return;}
    finally{busy=false;inboxBusy=false;if(live()&&ticket===inboxTicket){dueOnly.disabled=filter.disabled=refresh.disabled=false;status.disabled=update.disabled=remove.disabled=false;}}
    if(live()&&ticket===inboxTicket)void loadInbox();
   }
   update.onclick=()=>{if(status.value===lead.status){notice.textContent='No status change. Use Record completed follow-up after actual contact.';return;}if(statuses.includes(status.value))void mutate('PATCH',{status:status.value,revision:lead.revision});};
   if(dueAt!==null){
    const done=button('Record completed follow-up');done.onclick=()=>{if(busy||inboxBusy||!live()||!confirm('Confirm you have actually followed up with this lead. Update the reminder date?'))return;void mutate('PATCH',{status:lead.status==='new'?'contacted':lead.status,revision:lead.revision});};followPanel.append(done);
   }
   remove.onclick=()=>{if(!busy&&!inboxBusy&&confirm('Permanently delete this lead and its contact information?'))void mutate('DELETE');};
   const convert=button('Add to customers'),followUp=el('input');followUp.type='date';followUp.min='1900-01-01';followUp.max='2200-12-31';
   convert.onclick=async()=>{
    if(busy||inboxBusy||ticket!==inboxTicket||!live())return;
    if(!confirm('Add this lead as a prospective customer? The contact details and service request will be copied into this workspace. No messages will be sent.'))return;
    busy=true;inboxBusy=true;dueOnly.disabled=filter.disabled=refresh.disabled=status.disabled=update.disabled=remove.disabled=convert.disabled=followUp.disabled=true;notice.textContent='Checking customer records…';
    try{
     let doc;try{doc=await customerDocument(workspace,'customers');}catch(error){if(error.status!==404)throw error;doc={payload:{records:[]},revision:0};}
     if(!live()||ticket!==inboxTicket)return;
     const result=prepareLeadCustomer(doc.payload,lead,{id:crypto.randomUUID(),now:new Date().toISOString(),followUp:followUp.value});
     if(result.kind==='existing'){notice.textContent='Matching customer already exists: '+result.name+'. No record was changed.';return;}
     await saveCustomerDocument(workspace,'customers',result.payload,doc.revision);
     if(live()&&ticket===inboxTicket){notice.textContent='Prospective customer added. Reload the Customer Manager to view the record. Lead status is unchanged.';convert.textContent='Added to customers';}
    }catch(error){if(live()&&ticket===inboxTicket)notice.textContent=error.status===409?'Customer records changed elsewhere. Retry to check the latest records.':error.status===413?'Customer storage limit reached.':'Unable to add customer. Check the follow-up date and try again.';}
    finally{busy=false;inboxBusy=false;if(live()&&ticket===inboxTicket)dueOnly.disabled=filter.disabled=refresh.disabled=status.disabled=update.disabled=remove.disabled=convert.disabled=followUp.disabled=false;}
   };
   card.append(field('Lead status',status),update,followPanel,remove,field('Optional customer follow-up date',followUp),convert,notice);list.append(card);
  }
 }
 async function loadInbox(){
  if(inboxBusy)return;const ticket=++inboxTicket;inboxBusy=true;dueOnly.disabled=filter.disabled=refresh.disabled=true;list.replaceChildren();inboxNotice.textContent='Loading private leads…';
  try{const data=await api({view:'inbox',status:filter.value,due:dueOnly.checked?'1':''});if(!live()||ticket!==inboxTicket)return;renderLeads(data,ticket);inboxLoaded=true;}
  catch{if(live()&&ticket===inboxTicket)inboxNotice.textContent='Unable to load leads. Verify the service is configured and refresh.';}
  finally{inboxBusy=false;if(live()&&ticket===inboxTicket)dueOnly.disabled=filter.disabled=refresh.disabled=false;}
 }
 refresh.onclick=loadInbox;filter.onchange=loadInbox;dueOnly.onchange=loadInbox;inboxPanel.ontoggle=()=>{if(inboxPanel.open&&!inboxLoaded&&!inboxBusy)void loadInbox();};controls();
}
