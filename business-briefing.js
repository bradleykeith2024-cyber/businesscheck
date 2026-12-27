// Read-only business partner. Uses verified saved documents, never prompts a provider,
// writes records, sends messages or includes customer names/contact details in its output.
import {localDay,validDay,validGrowthState,previousMonth} from './growth-engine.js';
import {summarizeFinances} from './financial-summary.js';
import {validFinancialPayload,validExpensePayload} from './server-preparation/financial-validation.js';

const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const recordList=(payload,limit)=>Array.isArray(payload?.records)&&payload.records.length<=limit&&payload.records.every(r=>r&&typeof r==='object'&&typeof r.id==='string'&&r.id.length>0)&&new Set(payload.records.map(r=>r.id)).size===payload.records.length?payload.records:null;
const validTotal=n=>Number.isSafeInteger(n)&&n>=0;
const safeSum=(records,key)=>{const value=records.reduce((sum,r)=>sum+r[key],0);return validTotal(value)?value:null;};
const isManager=role=>['owner','admin'].includes(role);
export async function loadBusinessBriefing(workspace,role,read,today=localDay()){
 if(!isManager(role)||typeof workspace!=='string'||!workspace||!validDay(today))return null;
 const keys=['customers','drafts','performance','campaigns',...(role==='owner'?['growth']:[])];
 const entries=await Promise.all(keys.map(async key=>{
  try{const doc=await read(workspace,key);if(!Number.isSafeInteger(doc?.revision)||doc.revision<1)return [key,null];return [key,doc.payload];}
  catch{return [key,null];}
 }));
 return businessBriefing(Object.fromEntries(entries),role,today);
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
 if(validFinancialPayload(docs?.drafts)){
  try{
   const data=docs.drafts;invoiceSummary=summarizeFinances(data,{},month);
   const invoices=data.invoices||[],quotes=data.quotes||[],converted=new Set(invoices.map(i=>i.quoteId));
   const accepted=quotes.filter(q=>q.status==='accepted'&&!converted.has(q.id)).length;
   const outstanding=invoices.filter(i=>i.status==='issued'&&i.paidCents<i.total).length;
   const overdue=invoices.filter(i=>i.status==='issued'&&i.paidCents<i.total&&validDay(i.dueDate)&&i.dueDate<today).length;
   item('quotes','Quotes and invoices',accepted+' accepted quotes without an invoice; '+outstanding+' issued invoices with balances, '+overdue+' past a recorded due date. Outstanding: '+money(invoiceSummary.outstanding)+'.',accepted?'Review accepted quotes before creating invoice drafts; do not issue twice.':outstanding?'Review outstanding invoice details and verify payments before following up.':'Check quote and invoice status before preparing new work.');
   if(outstanding)drafts.push({title:'Invoice follow-up draft',text:'Hi [customer name], I am checking in on invoice [reference]. Please let me know if you have questions or if our payment record needs updating. Thank you. — [business name]'});
  }catch{invoiceSummary=null;missing.push('Quotes and invoices');}
 }else missing.push('Quotes and invoices');
 if(validExpensePayload(docs?.performance)){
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
 if(role==='owner'){
  if(validGrowthState(docs?.growth)){
   const goal=docs.growth.goal;
   if(goal&&invoiceSummary)item('growth','Monthly revenue target',money(invoiceSummary.received)+' recorded payments in '+month+' against a '+money(goal.revenueCents)+' monthly target; target date '+goal.date+'. Payments may include past work.','Review the remaining target and choose one practical weekly action.');
   else if(!goal)item('growth','Growth planning','No revenue target is saved in the verified growth record.','Set a measurable target and date if useful.');
   else missing.push('Goal progress');
  }else missing.push('Growth goal');
 }
 const campaigns=recordList(docs?.campaigns,100);
 const campaignKeys=['sent','replies','converted','revenueCents','costCents'];
 if(campaigns&&campaigns.every(r=>campaignKeys.every(k=>validTotal(r[k]))&&r.replies<=r.sent&&r.converted<=r.sent)){
  const sent=safeSum(campaigns,'sent'),replies=safeSum(campaigns,'replies'),converted=safeSum(campaigns,'converted');
  if([sent,replies,converted].every(validTotal)){
   item('campaigns','Marketing review',campaigns.length+' saved campaigns: '+sent+' messages, '+replies+' replies, '+converted+' conversions (all recorded activity, not unique people).','Review channels and results before planning a new campaign.');
   drafts.push({title:'Marketing draft',text:'Need help with [service]? [Business name] serves [service area]. Contact us for [verified offer or estimate details]. [Approved contact method]'});
  }else missing.push('Marketing activity');
 }else missing.push('Marketing activity');
 return {today,signals,missing,drafts};
}

export function mountBusinessBriefing(root,{workspace,role,read,targets}){
 if(!isManager(role))return {dispose(){}};
 const el=(tag,value)=>{const node=document.createElement(tag);if(value!==undefined)node.textContent=value;return node;};
 const title=el('h2','Daily business briefing'),help=el('p','Local, rule-based guidance from saved workspace records. No AI provider, messages, or changes to financial records. Refresh to review a new snapshot.');
 const refresh=el('button','Refresh business briefing'),status=el('p'),body=el('div');
 refresh.type='button';status.setAttribute('role','status');root.replaceChildren(title,help,refresh,status,body);
 let generation=0,disposed=false;
 async function reload(){
  if(disposed||refresh.disabled)return;const ticket=++generation;refresh.disabled=true;body.replaceChildren();status.textContent='Loading saved business signals…';
  try{
   const result=await loadBusinessBriefing(workspace,role,read);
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
