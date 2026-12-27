import {localDay,validCustomerServiceDraft} from './growth-engine.js';
import {customerRequest} from './customer-api.js';
import {renderJobCalendar,localMonth} from './job-calendar.js';

// Filters only operate on the already authorized, loaded job list.
export function filterScheduledJobs(records,month,day='',query='',status=''){
 const terms=query.trim().toLowerCase().split(/\s+/);
 return records.filter(job=>{
  if(!job.scheduled_date.startsWith(month+'-')||(day&&job.scheduled_date!==day)||(status&&job.status!==status))return false;
  const text=[job.title,job.location||''].join(' ').toLowerCase();
  return terms.every(term=>text.includes(term));
 }).sort((a,b)=>a.scheduled_date.localeCompare(b.scheduled_date)||a.title.localeCompare(b.title));
}

export function mountJobManager(root,workspace,role){
 const manager=['owner','admin'].includes(role),owner=role==='owner';
 const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const route=params=>'jobs?'+new URLSearchParams({workspace,...params});
 const refresh=el('button','Refresh schedule'),status=el('p'),list=el('div'),form=el('form'),title=el('input'),date=el('input'),location=el('input'),instructions=el('textarea'),assignee=el('select'),save=el('button','Schedule job'),month=el('input');
 refresh.type='button';save.type='submit';status.setAttribute('role','status');
 title.required=true;title.maxLength=160;date.type='date';date.required=true;location.maxLength=300;instructions.maxLength=2000;instructions.rows=3;month.type='month';month.value=localMonth();month.required=true;
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 assignee.add(new Option('Unassigned',''));
 form.append(field('Job title',title),field('Scheduled date',date),field('Job location',location),field('Employee instructions',instructions));
 if(owner)form.append(field('Assign to',assignee));
 const cancelEdit=el('button','Cancel edit'),draftNotice=el('p');cancelEdit.type='button';cancelEdit.hidden=true;draftNotice.hidden=true;draftNotice.setAttribute('role','status');form.prepend(draftNotice);form.append(save,cancelEdit);
 const calendar=el('section'),filters=el('div'),search=el('input'),jobStatus=el('select'),clearFilters=el('button','Clear job filters');
 search.type='search';search.maxLength=120;search.autocomplete='off';search.placeholder='Job title or location';
 search.style.cssText='display:block;width:100%;min-height:44px;padding:10px;border:1px solid #b8c9d9;border-radius:8px';
 search.setAttribute('aria-label','Search jobs');jobStatus.setAttribute('aria-label','Filter jobs by status');
 for(const [value,label] of [['','All statuses'],['scheduled','Scheduled'],['in_progress','In progress'],['completed','Completed'],['cancelled','Cancelled']])jobStatus.add(new Option(label,value));
 clearFilters.type='button';clearFilters.disabled=true;
 filters.append(el('p','Filter the job list for the selected month or day. Calendar counts show all loaded jobs.'),field('Search jobs',search),field('Filter jobs by status',jobStatus),clearFilters);
 root.replaceChildren(el('h2',manager?'Job scheduling':'My assigned jobs'),el('p',manager?'Schedule work and track job progress. Keep confidential financial details out of employee instructions.':'View your assignments and mark work started or completed.'),...(manager?[form]:[]),field('Schedule month',month),refresh,calendar,filters,status,list);
 let busy=false,records=[],people=new Map(),truncated=false,editing=null,rosterReady=false,selectedDay='',loaded=false;
 function setBusy(value){busy=value;refresh.disabled=save.disabled=month.disabled=title.disabled=date.disabled=location.disabled=instructions.disabled=value;assignee.disabled=value||!rosterReady;cancelEdit.disabled=value;search.disabled=jobStatus.disabled=value||!loaded;clearFilters.disabled=value||!loaded||(!search.value&&!jobStatus.value);for(const b of list.querySelectorAll('button'))b.disabled=value;}
 function render(){
  renderJobCalendar(calendar,month.value,records,selectedDay,day=>{if(!busy){selectedDay=day;render();}},truncated);
  renderList();
 }
 function renderList(){
  list.replaceChildren();
  const visible=filterScheduledJobs(records,month.value,selectedDay,search.value,jobStatus.value);
  const hasFilters=!!(search.value.trim()||jobStatus.value);
  clearFilters.disabled=busy||!loaded||(!search.value&&!jobStatus.value);
  for(const job of visible){
   const article=el('article'),heading=el('h3',job.title),details=el('p',job.scheduled_date+' · '+job.status.replaceAll('_',' '));
   article.style.border='1px solid #dce6ef';article.style.borderRadius='10px';article.style.padding='12px';article.style.margin='10px 0';
   article.append(heading,details);
   if(job.location)article.append(el('p','Location: '+job.location));
   if(job.instructions){const note=el('p',job.instructions);note.style.whiteSpace='pre-wrap';article.append(note);}
   if(manager)article.append(el('p','Assigned: '+(job.assigned_account_id?(people.get(job.assigned_account_id)||'Team member'):'Unassigned')));
   if(manager&&['scheduled','in_progress'].includes(job.status)){const edit=el('button','Edit / reschedule');edit.type='button';edit.onclick=()=>beginEdit(job);article.append(edit);}
   const actions=manager?['scheduled','in_progress','completed','cancelled'].filter(s=>s!==job.status):job.status==='scheduled'?['in_progress']:job.status==='in_progress'?['completed']:[];
   for(const next of actions){
    const labels={scheduled:'Mark scheduled',in_progress:'Start job',completed:'Complete job',cancelled:'Cancel job'};
    const b=el('button',labels[next]);b.type='button';b.setAttribute('aria-label',labels[next]+' — '+job.title);
    b.onclick=()=>void update(job,next);article.append(b);
   }
   list.append(article);
  }
  status.textContent=(visible.length?visible.length+' job(s) shown.':hasFilters?'No jobs match your search or status filter.':'No jobs in this view.')+(truncated?' Only 200 jobs for this month were loaded.':'');
 }
 search.oninput=()=>{if(!busy&&loaded)renderList();};jobStatus.onchange=search.oninput;
 clearFilters.onclick=()=>{if(!busy&&loaded){search.value='';jobStatus.value='';renderList();search.focus();}};
 async function load(){
  loaded=false;records=[];people=new Map();rosterReady=false;list.replaceChildren();assignee.replaceChildren(new Option('Unassigned',''));
  const result=await customerRequest(route({month:month.value}));
  if(!Array.isArray(result.jobs))throw Error('Invalid jobs');
  records=result.jobs;truncated=result.truncated===true;
  if(owner){
   try{const team=await customerRequest('team?'+new URLSearchParams({workspace}));for(const m of team.members){people.set(m.id,m.email);assignee.add(new Option(m.email+' ('+m.role+')',m.id));}rosterReady=true;}
   catch{status.textContent='Team roster unavailable. Jobs may still be scheduled unassigned.';}
  }
  loaded=true;render();
 }
 function resetEdit(){editing=null;form.reset();save.textContent='Schedule job';cancelEdit.hidden=true;draftNotice.hidden=true;draftNotice.textContent='';}
 function beginEdit(job){if(busy)return;draftNotice.hidden=true;draftNotice.textContent='';editing=job;title.value=job.title;date.value=job.scheduled_date;location.value=job.location||'';instructions.value=job.instructions||'';if(owner&&rosterReady){if(job.assigned_account_id&&!people.has(job.assigned_account_id))assignee.add(new Option('Current assigned employee',job.assigned_account_id));assignee.value=job.assigned_account_id||'';}save.textContent='Save job changes';cancelEdit.hidden=false;title.focus();}
 cancelEdit.onclick=resetEdit;
 async function perform(action){
  if(busy)return;setBusy(true);status.textContent='Updating schedule…';
  try{if(action)await action();resetEdit();await load();}
  catch{loaded=false;records=[];resetEdit();calendar.replaceChildren();list.replaceChildren();status.textContent='Unable to confirm job operation. Refresh before retrying.';}
  finally{setBusy(false);}
 }
 async function update(job,next){
  if(busy||!window.confirm('Change '+job.title+' to '+next.replaceAll('_',' ')+'?'))return;
  await perform(()=>customerRequest(route({id:job.id,revision:String(job.revision),status:next}),{method:'PATCH'}));
 }
 form.onsubmit=e=>{e.preventDefault();if(!manager||busy||!form.reportValidity())return;void perform(async()=>{const body={title:title.value.trim(),scheduled_date:date.value,location:location.value.trim(),instructions:instructions.value.trim(),...(owner&&rosterReady?{assigned_account_id:assignee.value||null}:{})};await customerRequest(route(editing?{id:editing.id,revision:String(editing.revision)}:{}),{method:editing?'PUT':'POST',body});});};
 month.onchange=()=>{if(!busy){if(!month.value)month.value=localMonth();selectedDay='';void perform();}};refresh.onclick=()=>void perform();void perform();
 return {prepareDraft(draft){
  if(!manager||!root.isConnected||busy||!loaded||!draft||typeof draft.title!=='string'||!draft.title.trim()||draft.title.length>160||Object.keys(draft).length!==1)return 'unavailable';
  if((editing||title.value||date.value||location.value||instructions.value||assignee.value)&&!window.confirm('Replace the unsaved job form with a new quote-based draft? No saved job will change.'))return 'cancelled';
  resetEdit();title.value=draft.title;draftNotice.hidden=false;
  draftNotice.textContent='Unsaved job draft. Review the copied service title for confidential details, choose a date, and add only information appropriate for the assigned crew. The quote stays separate.';
  return 'prepared';
 },prepareServiceDraft(draft){
  if(!manager||!root.isConnected||busy||!loaded||!validCustomerServiceDraft(draft,localDay()))return 'unavailable';
  if((editing||title.value||date.value||location.value||instructions.value||assignee.value)&&!window.confirm('Replace the unsaved job form with this customer service draft? No saved job will change.'))return 'cancelled';
  resetEdit();title.value=draft.title;date.value=draft.date;draftNotice.hidden=false;
  draftNotice.textContent='Unsaved customer service draft. Review the service title and date, then add only appropriate crew instructions. The customer record stays separate; no job has been scheduled.';
  return 'prepared';
 },focusDraft(){if(manager&&root.isConnected&&!busy)title.focus({preventScroll:true});}};
}
