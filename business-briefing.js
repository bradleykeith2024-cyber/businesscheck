// Read-only business partner. Uses verified saved documents, never prompts a provider,
// writes records, sends messages or includes customer names/contact details in its output.
import {localDay,validDay,validGrowthState,previousMonth,campaignSignals,repeatedJobDriver,customerServiceDateCounts} from './growth-engine.js';
import {completedJobSignals} from './growth-snapshot.js';
import {validEstimatePayload} from './server-preparation/estimate-validation.js';
import {summarizeFinances} from './financial-summary.js';
import {validFinancialPayload,validExpensePayload} from './server-preparation/financial-validation.js';

const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const recordList=(payload,limit)=>Array.isArray(payload?.records)&&payload.records.length<=limit&&payload.records.every(r=>r&&typeof r==='object'&&typeof r.id==='string'&&r.id.length>0)&&new Set(payload.records.map(r=>r.id)).size===payload.records.length?payload.records:null;
const isManager=role=>['owner','admin'].includes(role);
function scheduleWindow(today){
 const end=new Date(today+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+7);
 const through=end.toISOString().slice(0,10);
 return {through,months:[...new Set([today.slice(0,7),through.slice(0,7)])]};
}
// Read only complete authorized month pages. A truncated or malformed page cannot prove zero jobs.
export function scheduledJobSignals(pages,today){
 if(!validDay(today)||!Array.isArray(pages))return null;
 const {through,months}=scheduleWindow(today);
 if(pages.length!==months.length)return null;
 const seen=new Set(),ids=new Set(),active=[];
 for(const page of pages){
  if(!page||!months.includes(page.month)||seen.has(page.month)||page.result?.truncated!==false||!Array.isArray(page.result.jobs)||page.result.jobs.length>200)return null;
  seen.add(page.month);
  for(const j of page.result.jobs){
   if(!j||typeof j.id!=='string'||!j.id||j.id.length>128||ids.has(j.id)||!validDay(j.scheduled_date)||!j.scheduled_date.startsWith(page.month+'-')||!['scheduled','in_progress','completed','cancelled'].includes(j.status)||!(j.assigned_account_id===null||typeof j.assigned_account_id==='string'&&j.assigned_account_id.length>0&&j.assigned_account_id.length<=128))return null;
   ids.add(j.id);
   if(['scheduled','in_progress'].includes(j.status))active.push(j);
  }
 }
 const upcoming=active.filter(j=>j.scheduled_date>=today&&j.scheduled_date<=through);
 return {monthActive:active.filter(j=>j.scheduled_date.slice(0,7)===today.slice(0,7)).length,today:upcoming.filter(j=>j.scheduled_date===today).length,
  upcoming:upcoming.filter(j=>j.scheduled_date>today).length,pastThisMonth:active.filter(j=>j.scheduled_date<today).length,unassigned:upcoming.filter(j=>j.assigned_account_id===null).length,through};
}
async function readSchedule(workspace,today,readJobs){
 if(typeof readJobs!=='function')return null;
 try{return await Promise.all(scheduleWindow(today).months.map(async month=>({month,result:await readJobs(workspace,month)})));}
 catch{return null;}
}
export async function loadBusinessBriefing(workspace,role,read,today=localDay(),readJobs=null){
 if(!isManager(role)||typeof workspace!=='string'||!workspace||!validDay(today))return null;
 const keys=['customers','drafts','performance','campaigns','estimates',...(role==='owner'?['growth']:[])];
 const [entries,schedule]=await Promise.all([Promise.all(keys.map(async key=>{
  try{const doc=await read(workspace,key);if(!Number.isSafeInteger(doc?.revision)||doc.revision<1)return [key,null];return [key,doc.payload];}
  catch{return [key,null];}
 })),readSchedule(workspace,today,readJobs)]);
 return businessBriefing({...Object.fromEntries(entries),schedule},role,today);
}
export function businessBriefing(docs,role,today){
 if(!isManager(role)||!validDay(today))return null;
 const month=today.slice(0,7),signals=[],missing=[],drafts=[];
 const item=(tool,title,evidence,action)=>signals.push({tool,title,evidence,action});
 const customers=recordList(docs?.customers,500);
 if(customers&&customers.every(r=>!r.followUp||validDay(r.followUp))){
  const tracked=customers.filter(r=>['active','prospective'].includes(r.status)&&validDay(r.followUp));
  const due=tracked.filter(r=>r.followUp<=today).length;
  const end=new Date(today+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+7);
  const upcoming=tracked.filter(r=>r.followUp>today&&r.followUp<=end.toISOString().slice(0,10)).length;
  item('customers','Customer follow-ups',due+' due and '+upcoming+' upcoming within seven days, among '+customers.length+' saved customer records. Only dated active/prospective records count.',due?'Review each due follow-up and choose whether to contact the customer.':'Review missing follow-up dates and confirm what is scheduled.');
  if(due)drafts.push({title:'Customer follow-up draft',text:'Hi [customer name], I wanted to check in about [service or previous conversation]. Is there anything you need help with? Let me know what timing works for you. — [business name]'});
 }else missing.push('Customer follow-ups');
 let invoiceSummary=null,expenseSummary=null;
 if(validFinancialPayload(docs?.drafts)&&Array.isArray(docs.drafts.quotes)&&Array.isArray(docs.drafts.invoices)){
  try{
   const data=docs.drafts;invoiceSummary=summarizeFinances(data,{},month);
   const invoices=data.invoices||[],quotes=data.quotes||[],converted=new Set(invoices.filter(i=>i.status!=='void').map(i=>i.quoteId));
   const accepted=quotes.filter(q=>q.status==='accepted'&&!converted.has(q.id)).length;
   const outstanding=invoices.filter(i=>i.status==='issued'&&i.paidCents<i.total).length;
   const overdue=invoices.filter(i=>i.status==='issued'&&i.paidCents<i.total&&validDay(i.dueDate)&&i.dueDate<today).length;
   item('quotes','Quotes and invoices',accepted+' accepted quotes without an invoice; '+outstanding+' issued invoices with balances, '+overdue+' past a recorded due date. Outstanding: '+money(invoiceSummary.outstanding)+'.',accepted?'Review accepted quotes before creating invoice drafts; do not issue twice.':outstanding?'Review outstanding invoice details and verify payments before following up.':'Check quote and invoice status before preparing new work.');
   if(outstanding)drafts.push({title:'Invoice follow-up draft',text:'Hi [customer name], I am checking in on invoice [reference]. Please let me know if you have questions or if our payment record needs updating. Thank you. — [business name]'});
  }catch{invoiceSummary=null;missing.push('Quotes and invoices');}
 }else missing.push('Quotes and invoices');
 if(validExpensePayload(docs?.performance)&&Array.isArray(docs.performance.expenses)){
  try{expenseSummary=summarizeFinances({},docs.performance,month);
   const largest=Object.entries(expenseSummary.categories).sort((a,b)=>b[1]-a[1])[0];
   item('finances','Recorded expenses',money(expenseSummary.expenses)+' in '+month+' expenses.'+(largest?' Largest recorded category: '+largest[0]+' ('+money(largest[1])+').':''),largest?'Review this category for waste, switching costs, and quality impact before making changes.':'Check whether all relevant expenses are recorded.');
  }catch{expenseSummary=null;missing.push('Expenses');}
 }else missing.push('Expenses');
 if(invoiceSummary&&expenseSummary){
  const net=invoiceSummary.received-expenseSummary.expenses;
  item('reports','Recorded cash-flow snapshot',month+' (payment timestamps grouped in UTC): '+money(invoiceSummary.received)+' payments less '+money(expenseSummary.expenses)+' expenses = '+money(net)+' recorded net cash flow. Not a bank balance or verified profit.','Review the financial report and compare complete reporting months.');
  try{
   const last=previousMonth(month),earlier=previousMonth(last);
   const a=summarizeFinances(docs.drafts,docs.performance,last),b=summarizeFinances(docs.drafts,docs.performance,earlier);
   if((a.received||a.expenses)&&(b.received||b.expenses)){
    const change=(latest,prior)=>latest===prior?'unchanged':money(Math.abs(latest-prior))+(latest>prior?' higher':' lower');
    item('reports','Recorded financial trend',last+' compared with '+earlier+': payments '+change(a.received,b.received)+', expenses '+change(a.expenses,b.expenses)+'. These are recorded amounts for completed calendar months; missing activity may affect comparisons.','Investigate the timing of payments and expenses before acting on the trend.');
   }
  }catch{/* No reliable period comparison. */}

 }
 const jobs=completedJobSignals({payload:docs?.estimates});
 if(jobs){
  const driver=repeatedJobDriver(jobs);
  const adverse=jobs.lossJobs>0||jobs.hoursOverJobs>0||jobs.profitChange<0||!!driver;
  const evidence=jobs.count+' saved completed-job snapshots: '+jobs.lossJobs+' recorded losses; '+jobs.hoursOverJobs+' exceeded estimated paid hours. Total job profit difference versus estimates: '+money(jobs.profitChange)+'. Job snapshots may overlap financial records and do not establish overall business profit.'+(driver?' '+driver.evidence:'');
  const action=driver?driver.action:adverse?'Review the saved job comparisons and adjust one scope, pricing or crew assumption before estimating similar work.':'Review saved comparisons before repeating pricing or crew assumptions on similar work.';
  if(adverse)signals.splice(Math.min(2,signals.length),0,{tool:'estimate',title:'Completed-job performance',evidence,action});
  else item('estimate','Completed-job performance',evidence,action);
 }else if(validEstimatePayload(docs?.estimates)&&!(docs.estimates.completedJobs||[]).length){
  item('estimate','Completed-job performance','No completed-job snapshots are saved.','Compare a completed job with its estimate to record actual costs and paid hours.');
 }else missing.push('Completed-job performance');
 if(role==='owner'){
  if(validGrowthState(docs?.growth)){
   const goal=docs.growth.goal;
   if(goal&&invoiceSummary)item('growth','Monthly revenue target',money(invoiceSummary.received)+' recorded payments in '+month+' against a '+money(goal.revenueCents)+' monthly target; target date '+goal.date+'. Payments may include past work.','Review the remaining target and choose one practical weekly action.');
   else if(!goal)item('growth','Growth planning','No revenue target is saved in the verified growth record.','Set a measurable target and date if useful.');
   else missing.push('Goal progress');
  }else missing.push('Growth goal');
 }
 const campaigns=campaignSignals(docs?.campaigns);
 if(campaigns){
  item('campaigns','Marketing review',campaigns.count+' saved campaigns: '+campaigns.sent+' messages, '+campaigns.replies+' replies, '+campaigns.converted+' conversions (all recorded activity, not unique people). '+campaigns.noConversion+' campaigns with messages have no recorded conversion; '+campaigns.belowSpend+' recorded revenue below campaign spend; '+campaigns.missingSpend+' missing spend. Counts may overlap; not net profit.',
   campaigns.noConversion||campaigns.belowSpend?'Verify attribution and entered costs before deciding whether to change campaign spending.':'Review channels and results before planning a new campaign.');
  if(campaigns.count)drafts.push({title:'Marketing draft',text:'Need help with [service]? [Business name] serves [service area]. Contact us for [verified offer or estimate details]. [Approved contact method]'});
 }else missing.push('Marketing activity');
 const serviceDates=customerServiceDateCounts(customers,today);
 if(serviceDates){
  const evidence=serviceDates.past+' past recorded next service dates, '+serviceDates.today+' today, '+serviceDates.soon+' in the next seven days, '+serviceDates.later+' later; '+serviceDates.missing+' missing and '+serviceDates.invalid+' invalid. Active/prospective CRM records only; these are not scheduled jobs or proof of missed services.';
  const action=serviceDates.past||serviceDates.invalid?'Review past or invalid customer service dates and verify whether to update the record.':serviceDates.today||serviceDates.soon?'Confirm upcoming customer service plans against the job schedule.':'Review missing dates only where a future service is relevant.';
  item('customers','Customer service dates',evidence,action);
 }
 const schedule=scheduledJobSignals(docs?.schedule,today);
 if(schedule){
  const evidence=schedule.monthActive+' active jobs in '+month+'; '+schedule.today+' scheduled for today; '+schedule.upcoming+' due in the next seven days (through '+schedule.through+'); '+schedule.pastThisMonth+' past their recorded date this month; '+schedule.unassigned+' unassigned today or in the next seven days. Only scheduled or in-progress jobs count.';
  const action=schedule.pastThisMonth?'Review jobs past their recorded date this month and verify whether work is complete or needs rescheduling.':schedule.unassigned?'Review upcoming assignments and confirm crew availability.':schedule.today||schedule.upcoming?'Review the next jobs and confirm crew, timing and supplies.':'Review the schedule before booking new work.';
  const signal={tool:'jobs',title:'Upcoming work',evidence,action};
  if(schedule.today||schedule.pastThisMonth||schedule.unassigned)signals.unshift(signal);else signals.push(signal);
 }else missing.push('Job schedule');
 return {today,signals,missing,drafts};
}

export function mountBusinessBriefing(root,{workspace,role,read,readJobs,targets}){
 if(!isManager(role))return {dispose(){}};
 const el=(tag,value)=>{const node=document.createElement(tag);if(value!==undefined)node.textContent=value;return node;};
 const title=el('h2','Daily business briefing'),help=el('p','Local, rule-based guidance from saved workspace records. No AI provider, messages, or changes to financial records. Refresh to review a new snapshot.');
 const refresh=el('button','Refresh business briefing'),status=el('p'),body=el('div');
 refresh.type='button';status.setAttribute('role','status');root.replaceChildren(title,help,refresh,status,body);
 let generation=0,disposed=false;
 async function reload(){
  if(disposed||refresh.disabled)return;const ticket=++generation;refresh.disabled=true;body.replaceChildren();status.textContent='Loading saved business signals…';
  try{
   const result=await loadBusinessBriefing(workspace,role,read,localDay(),readJobs);
   if(disposed||ticket!==generation||!root.isConnected||!result)return;
   status.textContent='Snapshot for '+result.today+'. '+(result.missing.length?'Not verified: '+result.missing.join(', ')+'.':'Reviewed available saved records.');
   if(!result.signals.length)body.append(el('p','No verified business signals yet. Open your tools to start recording business activity.'));
   for(const signal of result.signals){
    const card=el('article');card.append(el('h3',signal.title),el('p',signal.evidence),el('p',signal.action));
    const target=targets[signal.tool];
    if(target?.isConnected&&!target.hidden){const go=el('button','Review '+signal.title.toLowerCase());go.type='button';go.onclick=()=>{if(disposed||target.hidden||!target.isConnected)return;if(target.tagName==='DETAILS')target.open=true;target.scrollIntoView({block:'start'});target.querySelector('summary,h2,button')?.focus({preventScroll:true});};card.append(go);}
    body.append(card);
   }
   if(result.signals.length){const plan=el('ol');for(const signal of result.signals.slice(0,3))plan.append(el('li',signal.action));body.append(el('h3','Suggested actions this week'),plan);}
   if(result.drafts.length){const section=el('details');section.append(el('summary','Draft messages for your review'));for(const draft of result.drafts)section.append(el('h3',draft.title),el('p',draft.text));section.append(el('p','Replace placeholders, verify facts and consent before sending anything. Nothing is sent from here.'));body.append(section);}
  }catch{if(!disposed&&ticket===generation&&root.isConnected)status.textContent='Unable to review saved business records. Refresh to retry.';}
  finally{if(!disposed&&ticket===generation)refresh.disabled=false;}
 }
 refresh.onclick=reload;void reload();return {dispose(){disposed=true;++generation;root.replaceChildren();}};
}

