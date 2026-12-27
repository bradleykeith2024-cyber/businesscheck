import {onboardingRecommendation,industryStarterGuide} from './onboarding-personalization.js';
import {validGrowthState,localDay} from './growth-engine.js';
import {normalizeWebsite} from './website-builder-core.js';
import {validFinancialPayload,validExpensePayload} from './server-preparation/financial-validation.js';
// Read-only progress, scoped to the selected workspace and role; unknown does not count.
export async function loadSavedMilestones(workspace,role,read,today=localDay()){
 if(!['owner','admin'].includes(role))return {};
 const keys=['customers','drafts','performance',...(role==='owner'?['growth','website']:[])];
 const entries=await Promise.all(keys.map(async key=>{
  try{
   const d=await read(workspace,key);
   if(!Number.isSafeInteger(d.revision)||d.revision<1)return [key,undefined];
   return [key,d.payload];
  }catch(e){return [key,e.status===404?null:undefined];}
 }));
 const docs=Object.fromEntries(entries),m={};
 const customers=docs.customers,financial=docs.drafts,expenses=docs.performance,growth=docs.growth,website=docs.website;
 m.customers=customers===null?false:Array.isArray(customers?.records)?customers.records.some(c=>typeof c?.id==='string'&&typeof c?.name==='string'&&!!c.name.trim()):null;
 m.quotes=financial===null?false:validFinancialPayload(financial)?(financial.quotes||[]).length>0:null;
 const payment=validFinancialPayload(financial)?(financial.invoices||[]).some(i=>i.status==='issued'&&(i.payments||[]).some(p=>!(i.paymentCorrections||[]).some(c=>c.paymentId===p.id)&&Number.isFinite(Date.parse(p.recordedAt))&&new Date(p.recordedAt).toISOString().slice(0,10)<=today)):financial===null?false:null;
 const expense=validExpensePayload(expenses)?(expenses.expenses||[]).some(e=>e.date<=today):expenses===null?false:null;
 m.finances=payment===true||expense===true?true:payment===false&&expense===false?false:null;
 if(role==='owner'){
  m.growth=growth===null?false:validGrowthState(growth)?(growth.reviews||[]).some(r=>r.day<=today):null;
  m.goal=growth===null?false:validGrowthState(growth)?!!growth.goal:null;
  if(website===null)m.website=false;
  else if(website===undefined)m.website=null;
  else{try{normalizeWebsite(website,{complete:true});m.website=true;}catch{m.website=false;}}
 }
 return m;
}

export function onboardingState(profile,role,milestones={}){
 const manager=['owner','admin'].includes(role);
 if(!manager&&!['member','viewer'].includes(role))return null;
 const filled=key=>typeof profile?.[key]==='string'&&profile[key].trim().length>0;
 const profileReady=filled('name')&&filled('industry')&&filled('services');
 return {manager,profileReady,steps:[
  ...(manager?[{key:'profile',label:'Set up your business profile',description:profileReady?'Your business name, industry and services are saved.':'Save your business name, industry and services. Other details are optional.',complete:profileReady}]:[]),
  {key:'jobs',label:'Organize your work',description:'View jobs and scheduling for your workspace.',complete:false},
  ...(manager?[{key:'customers',label:'Organize your customers',description:'Add or review a saved customer record.',complete:milestones.customers===true},{key:'quotes',label:'Prepare an estimate or quote',description:'Save your first quote.',complete:milestones.quotes===true},{key:'finances',label:'Record your first financial activity',description:'Record a payment or expense in a reporting month, using reliable information.',complete:milestones.finances===true}]:[]),
  ...(role==='owner'?[{key:'growth',label:'Review your first Business Health Score',description:'Open the Health Dashboard & AI Advisor. Enter reliable records and save a review; insufficient data will be shown honestly.',complete:milestones.growth===true},{key:'goal',label:'Set your first growth goal',description:'Save a measurable revenue target and its target date in the roadmap.',complete:milestones.goal===true},{key:'website',label:'Prepare your business website',description:'Choose a layout and save a private site draft. Publishing is always a separate decision.',complete:milestones.website===true}]:[]),
  {key:'assistant',label:'Ask BusinessCheck AI',description:'Explore AI assistance when enabled for this workspace.',complete:false}
 ]};
}
export function mountOnboarding(root,{profile,role,targets,milestones={},refresh}){
 const state=onboardingState(profile,role,milestones);root.replaceChildren();root.hidden=!state;if(!state)return;
 const heading=document.createElement('h2');heading.textContent='Get started';
 const intro=document.createElement('p');intro.textContent='Choose a starting point. For pilot testing, use fictional records only. You can use the other tools without completing these suggestions.';root.append(heading,intro);
 const next=document.createElement('p');next.className='next-recommendation';next.textContent=state.manager&&!state.profileReady?'Suggested next step: Save your business profile so your tools can use the correct business details.':(role==='owner'?'Suggested next step: Start with your customers and financial records, then review your Business Health Score and opportunities.':'Suggested next step: Open a tool below to organize your next job, customer or quote.');if(!state.manager)next.textContent='Suggested next step: Choose an available tool for your role.';
 const available=state.steps.filter(step=>targets[step.key]?.isConnected&&!targets[step.key].hidden).map(step=>step.key);
 const personalized=state.profileReady?onboardingRecommendation(profile,role,available):null;
 if(personalized){const step=state.steps.find(s=>s.key===personalized);next.textContent='Based on your saved optional answers: '+step.label+'. '+step.description;}
 root.append(next);
 const industry=industryStarterGuide(profile,role,Object.keys(targets).filter(key=>targets[key]?.isConnected&&!targets[key].hidden));
 if(industry){
  const starter=document.createElement('div'),heading=document.createElement('h3');heading.textContent=industry.name+' starter tools';starter.append(heading);
  const help=document.createElement('p');help.textContent='Suggested workflow using the tools already available in this workspace. Adjust these steps for your actual services.';starter.append(help);
  for(const tool of industry.tools){const target=targets[tool.key],button=document.createElement('button');button.type='button';button.textContent=tool.label;
   button.onclick=()=>{if(!target.isConnected||target.hidden)return;if(target.tagName==='DETAILS')target.open=true;target.scrollIntoView({block:'start'});target.querySelector('summary,h2,button')?.focus({preventScroll:true});};const row=document.createElement('div'),description=document.createElement('p');description.textContent=tool.description;row.append(button,description);starter.append(row);}
  root.append(starter);
 }
 if(state.manager&&refresh){const progress=document.createElement('p');progress.setAttribute('role','status');const tracked=state.steps.filter(s=>!['jobs','assistant'].includes(s.key));progress.textContent=tracked.filter(s=>s.complete).length+' of '+tracked.length+' saved milestones complete.'+(tracked.some(s=>s.key!=='profile'&&milestones[s.key]==null)?' Some records could not yet be verified.':'');const reload=document.createElement('button');reload.type='button';reload.textContent='Refresh saved progress';reload.onclick=()=>{reload.disabled=true;refresh();};root.append(progress,reload);}
 for(const step of state.steps){
  const target=targets[step.key];if(!target||target.hidden)continue;
  const item=document.createElement('div');item.className='onboarding-step';
  const text=document.createElement('div'),title=document.createElement('strong'),description=document.createElement('p');
  title.textContent=step.label;description.textContent=(step.complete?'Saved — ':Object.hasOwn(milestones,step.key)&&milestones[step.key]===null?'Not verified — ':'')+step.description;text.append(title,description);
  const button=document.createElement('button');button.type='button';button.textContent=step.key==='profile'&&step.complete?'Review profile':({profile:'Set up profile',jobs:'Open jobs',customers:'Open customers',quotes:'Open quotes',finances:'Open expenses',goal:'Open goal setup',growth:'Open Health Dashboard',website:'Open Website Builder',assistant:'Open assistant'})[step.key]??'Open';
  button.addEventListener('click',()=>{if(target.hidden||!target.isConnected)return;if(target.tagName==='DETAILS')target.open=true;target.scrollIntoView({block:'start',behavior:'auto'});const focus=target.querySelector('summary,input:not([disabled]),textarea:not([disabled]),button:not([disabled])');focus?.focus({preventScroll:true});});
  item.append(text,button);root.append(item);
 }
}

// Search only tools already made available for the selected workspace and role.
export function mountWorkspaceToolFinder(root,tools){
 root.replaceChildren();root.hidden=false;
 const available=tools.filter(tool=>tool.target?.isConnected&&!tool.target.hidden);
 const heading=document.createElement('h2');heading.textContent='Find a business tool';
 const label=document.createElement('label'),input=document.createElement('input');label.textContent='Search workspace tools';input.type='search';input.placeholder='Try customers, jobs, quotes or finances';input.maxLength=100;input.autocomplete='off';label.append(input);
 const status=document.createElement('p');status.setAttribute('role','status');
 const results=document.createElement('div');results.className='workspace-tool-results';
 root.append(heading,label,status,results);
 function render(){
  const query=input.value.trim().toLowerCase();results.replaceChildren();
  if(!query){status.textContent='Search '+available.length+' tools by name or what they help you do.';return;}
  const terms=query.split(/\s+/);
  const matches=available.filter(tool=>terms.every(term=>(tool.label+' '+tool.description).toLowerCase().includes(term))&&!tool.target.hidden&&tool.target.isConnected);
  status.textContent=matches.length?matches.length+' matching '+(matches.length===1?'tool':'tools')+'.':'No matching tools available in this workspace. Try another search.';
  for(const tool of matches){const card=document.createElement('article'),title=document.createElement('strong'),description=document.createElement('p'),go=document.createElement('button');title.textContent=tool.label;description.textContent=tool.description;go.type='button';go.textContent='Go to '+tool.label;go.onclick=()=>{if(!tool.target.isConnected||tool.target.hidden)return;if(tool.target.tagName==='DETAILS')tool.target.open=true;tool.target.scrollIntoView({block:'start'});tool.target.querySelector('summary,input:not([disabled]),textarea:not([disabled]),button:not([disabled])')?.focus({preventScroll:true});};card.append(title,description,go);results.append(card);}
 }
 input.addEventListener('input',render);render();
}

