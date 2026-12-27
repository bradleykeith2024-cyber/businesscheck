import {matchesSavedJobName,quoteDraftFromEstimate,completedJobsCSV,summarizeCompletedJobs,compareCompletedJob,estimateJob,compareCrews,priceForMargin} from './job-intelligence.js';
import {customerDocument,saveCustomerDocument} from './customer-api.js';
import {industryEstimateStarter} from './onboarding-personalization.js';
import {validEstimatePayload} from './server-preparation/estimate-validation.js';

export function mountJobEstimator(root,workspace,{onPrepareQuote}={}){
 const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 function numeric(value,min=0,max=1e9,step='any'){const n=el('input');n.type='number';n.min=String(min);n.max=String(max);n.step=step;n.required=true;n.value=String(value);return n;}
 function choice(options){const n=el('select');for(const [value,label] of options)n.add(new Option(label,value));return n;}
 const basisOptions=[['area','Square feet'],['perimeter','Linear feet'],['fixed','Whole job']];
 const form=el('form'),sections=el('div'),materials=el('div'),result=el('section'),notice=el('p'),industryPanel=el('section');industryPanel.hidden=true;
 notice.setAttribute('role','status');
 const sectionRows=[],materialRows=[];
 const savedPanel=el('section'),savedList=el('ul'),savedStatus=el('p'),refresh=el('button','Refresh saved estimates'),recordName=el('input'),saveRecord=el('button','Save estimate'),newRecord=el('button','New estimate');
 refresh.type=saveRecord.type=newRecord.type='button';recordName.maxLength=160;savedStatus.setAttribute('role','status');saveRecord.disabled=true;let records=[],completedJobs=[],revision=0,ready=false,busy=false,current=null,calculated=null;
 const completedList=el('ul'),completedSummary=el('section'),exportCompleted=el('button','Download completed jobs CSV');
 function searchControl(label){
  const input=el('input'),status=el('p');
  input.type='search';input.maxLength=160;input.autocomplete='off';input.style.cssText='display:block;width:100%;box-sizing:border-box;min-height:44px';
  status.setAttribute('role','status');status.hidden=true;
  const panel=el('div');panel.append(field(label,input),status);
  input.oninput=applyFilters;
  return {input,status,panel};
 }
 const estimateSearch=searchControl('Search saved estimates'),completedSearch=searchControl('Search completed jobs');
 function applyFilters(){
  for(const [control,items,list,label] of [[estimateSearch,records,savedList,'saved estimates'],[completedSearch,completedJobs,completedList,'completed jobs']]){
   let shown=0;
   items.forEach((record,i)=>{const visible=matchesSavedJobName(record,control.input.value);list.children[i].hidden=!visible;if(visible)shown++;});
   control.input.disabled=!ready;control.status.hidden=!ready;
   control.status.textContent=!items.length?'No '+label+' yet.':shown?shown+' of '+items.length+' '+label+' shown.':'No matching '+label+'.';
  }
 }
 exportCompleted.type='button';exportCompleted.disabled=true;
 savedPanel.append(el('h3','Saved estimates'),refresh,savedStatus,estimateSearch.panel,savedList,field('Estimate name',recordName),saveRecord,newRecord,el('h3','Saved completed jobs'),completedSummary,exportCompleted,el('p','Downloads all saved job names and figures to your device, even when the list is filtered. Keep the file private. No records are sent or changed.'),completedSearch.panel,completedList);
 const addSection=el('button','Add rectangular section'),addMaterial=el('button','Add material'),calculate=el('button','Calculate estimate');
 addSection.type=addMaterial.type='button';calculate.type='submit';
 function row(container,rows,fields,read){
  if(rows.length>=100)return;
  const group=el('fieldset'),remove=el('button','Remove');remove.type='button';
  for(const [name,input] of fields)group.append(field(name,input));
  group.append(remove);container.append(group);
  const item={read};rows.push(item);
  remove.onclick=()=>{rows.splice(rows.indexOf(item),1);group.remove();invalidate();};
  invalidate();
 }
 function invalidate(){calculated=null;saveRecord.disabled=true;result.replaceChildren();notice.textContent='Calculate to update your estimate.';}
 function section(value={}){const length=numeric(value.length??'',0.001,100000),width=numeric(value.width??'',0.001,100000);row(sections,sectionRows,[['Length (ft)',length],['Width (ft)',width]],()=>({length:length.valueAsNumber,width:width.valueAsNumber}));}
 function material(value={}){
  const name=el('input'),unit=el('input'),basis=choice(basisOptions),quantity=numeric('',0),waste=numeric(0,0,1000),size=numeric(1,0.000001),cost=numeric('',0);
  name.required=unit.required=true;name.maxLength=unit.maxLength=160;name.value=value.name??'';unit.value=value.unit??'';basis.value=value.basis??'area';quantity.value=value.quantityPerUnit??'';waste.value=value.wastePercent??0;size.value=value.packageSize??1;cost.value=value.packageCost??'';
  row(materials,materialRows,[['Material name',name],['Unit (e.g. gallon, bag)',unit],['Quantity basis',basis],['Units required per basis unit',quantity],['Waste (%)',waste],['Units per package',size],['Cost per package ($)',cost]],()=>({name:name.value,unit:unit.value,basis:basis.value,quantityPerUnit:quantity.valueAsNumber,wastePercent:waste.valueAsNumber,packageSize:size.valueAsNumber,packageCost:cost.valueAsNumber}));
 }
 const crew=numeric(1,1,1000,'1'),basis=choice(basisOptions),rate=numeric('',0.000001),efficiency=numeric(100,1,100),setup=numeric(0,0,10000),labor=numeric('',0),other=numeric(0),price=numeric('');
 form.append(el('h3','Measurements'),el('p','Use feet. Perimeter is the sum of each rectangle, not the outside boundary of joined sections.'),sections,addSection,el('h3','Labor and crew'),field('Crew size',crew),field('Productivity basis',basis),field('Basis units per worker-hour',rate),field('Expected efficiency (%)',efficiency),field('Setup time for entire crew (hours)',setup),field('Loaded labor cost per worker-hour ($)',labor),el('h3','Materials'),materials,addMaterial,el('h3','Pricing'),field('Other job costs ($)',other),field('Proposed customer price ($)',price),calculate);
 root.replaceChildren(el('h2','Job Intelligence'),el('p','Private planning calculator. Enter your own measured dimensions, production rates and costs. Estimates are not guaranteed outcomes. Records are saved only when requested and are not sent to AI.'),savedPanel,industryPanel,form,notice,result);
 const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}),fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:3});
 function line(dl,key,value){dl.append(el('dt',key),el('dd',value));}
 form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
 addSection.onclick=()=>section();addMaterial.onclick=()=>material();
 form.onsubmit=e=>{
  e.preventDefault();result.replaceChildren();
  try{
   const input={sections:sectionRows.map(r=>r.read()),crewSize:crew.valueAsNumber,laborBasis:basis.value,productivity:rate.valueAsNumber,efficiencyPercent:efficiency.valueAsNumber,setupHours:setup.valueAsNumber,hourlyLaborCost:labor.valueAsNumber,materials:materialRows.map(r=>r.read()),otherCosts:other.valueAsNumber,price:price.valueAsNumber};
   if(input.laborBasis!=='fixed'&&!input.sections.length)throw Error('Add measurements or choose whole job.');
   if(input.materials.some(m=>m.basis!=='fixed')&&!input.sections.length)throw Error('Add measurements for area or perimeter materials.');
   const estimate=estimateJob(input),summary=el('dl');
   line(summary,'Area',fmt.format(estimate.measurements.area)+' sq ft');line(summary,'Sum of section perimeters',fmt.format(estimate.measurements.perimeter)+' ft');line(summary,'Estimated elapsed time',fmt.format(estimate.elapsedHours)+' hours');line(summary,'Paid worker-hours',fmt.format(estimate.paidWorkerHours));
   for(const [key,label] of [['laborCents','Labor cost'],['materialCents','Materials cost'],['otherCents','Other costs'],['totalCostCents','Estimated total cost'],['revenueCents','Customer price'],['profitCents','Estimated job profit before unentered costs and taxes']])line(summary,label,currency.format(estimate[key]/100));
   line(summary,'Estimated margin',estimate.marginPercent===null?'Not applicable':fmt.format(estimate.marginPercent)+'%');
   const items=el('ul');for(const m of estimate.materials)items.append(el('li',m.name+': '+fmt.format(m.requiredQuantity)+' '+m.unit+' required; buy '+fmt.format(m.purchasedQuantity)+' ('+fmt.format(m.packages)+' packages), '+currency.format(m.costCents/100)));
   result.append(el('h3','Estimate results'),summary,el('h3','Material purchase list'),items,el('p','Crew productivity assumes work can be divided across workers. Include overhead, travel and other relevant expenses in your inputs.'));
   if(typeof onPrepareQuote==='function'){
    const draft=quoteDraftFromEstimate(input),prepare=el('button','Prepare quote from estimate');
    prepare.type='button';prepare.disabled=!draft;
    result.append(prepare,el('p',draft?'Copy only the proposed price before tax into an unsaved quote. Choose the customer, service and tax separately.':'Enter a positive proposed customer price up to $1,000,000 to prepare a quote.'));
    prepare.onclick=()=>{
     if(!draft||calculated!==input||busy||!root.isConnected)return;
     const status=onPrepareQuote(draft);
     if(status==='prepared')notice.textContent='Price copied into an unsaved quote. No quote saved or sent.';
     else if(status==='unavailable')notice.textContent='Quote preparation unavailable. Refresh the workspace and retry.';
    };
   }
   result.append(scenarioPanel(input,estimate),completedPanel(input));
   calculated=input;saveRecord.disabled=!ready||busy;notice.textContent='Estimate calculated.';
  }catch(error){notice.textContent=error instanceof Error?error.message:'Unable to calculate estimate.';}
 };

 function scenarioPanel(input,estimate){
  const panel=el('section'),maxCrew=numeric(Math.min(100,Math.max(4,input.crewSize)),1,100,'1'),target=numeric('',0.001),margin=numeric(25,0,99.99,'0.01'),output=el('div'),button=el('button','Compare crews and pricing');
  target.required=false;button.type='button';
  panel.append(el('h3','Crew and pricing scenarios'),el('p','Compare alternatives using the same productivity and efficiency assumptions. Larger crews may require different rates in practice.'),field('Maximum available workers',maxCrew),field('Target completion hours (optional)',target),field('Desired profit margin (%)',margin),button,output);
  function render(){
   output.replaceChildren();
   try{
    const comparison=compareCrews(input,maxCrew.valueAsNumber,target.value===''?null:target.valueAsNumber),suggested=priceForMargin(estimate.totalCostCents,margin.valueAsNumber);
    output.append(el('p','Price for target margin using the current crew: '+currency.format(suggested.priceCents/100)));
    const best=comparison.lowestCost;
    output.append(el('p',best?'Lowest estimated cost'+(comparison.targetHours===null?'':' within target duration')+': '+best.crewSize+' worker(s), '+fmt.format(best.elapsedHours)+' hours, '+currency.format(best.totalCostCents/100):'No tested crew meets the target duration.'));
    const table=el('table'),head=el('tr'),body=el('tbody'),wrap=el('div');wrap.style.overflowX='auto';
    for(const label of ['Workers','Hours','Labor','Total cost','Profit','Meets target']){const th=el('th',label);th.scope='col';head.append(th);}
    const thead=el('thead');thead.append(head);table.append(thead,body);
    for(const s of comparison.scenarios){const row=el('tr');for(const value of [s.crewSize,fmt.format(s.elapsedHours),currency.format(s.laborCents/100),currency.format(s.totalCostCents/100),currency.format(s.profitCents/100),s.meetsTarget===null?'—':s.meetsTarget?'Yes':'No'])row.append(el('td',String(value)));body.append(row);}
    wrap.append(table);output.append(wrap);
   }catch(error){output.replaceChildren(el('p',error instanceof Error?error.message:'Unable to compare scenarios.'));}
  }
  button.onclick=render;for(const control of [maxCrew,target,margin])control.oninput=()=>output.replaceChildren(el('p','Select Compare crews and pricing to update.'));
  render();return panel;
 }
 function completedPanel(input){
  const panel=el('details'),entry=el('form'),output=el('div'),fields={};
  panel.append(el('summary','Compare a completed job with this estimate'),
   el('p','Use the same scope and exclude sales tax. Include all crew members’ paid hours. Two workers for three hours equals six worker-hours.'),
   el('p','Save a named completed-job snapshot to review later. Unsaved results clear when the estimate changes. These records are separate from invoices and financial reports.'));
  entry.autocomplete='off';
  for(const [key,label] of Object.entries({revenue:'Actual revenue ($)',labor:'Actual loaded labor cost ($)',materials:'Actual materials ($)',other:'Other costs including overhead ($)',hours:'Actual paid worker-hours'})){
   fields[key]=numeric('',0,1e9,key==='hours'?'any':0.01);
   entry.append(field(label,fields[key]));
  }
  const compare=el('button','Compare actual results');
  compare.type='submit';
  output.setAttribute('role','status');
  const name=el('input'),saveCompleted=el('button','Save completed job');
  name.maxLength=160;name.required=false;saveCompleted.type='button';saveCompleted.disabled=true;
  let pending=null;
  entry.append(compare,field('Completed job name (for saving)',name),saveCompleted);
  saveCompleted.onclick=async()=>{
   if(!pending||calculated!==input||busy||!ready)return;
   const label=name.value.trim();if(!label){savedStatus.textContent='Enter a completed job name.';name.focus();return;}
   const report={id:crypto.randomUUID(),name:label,updatedAt:Date.now(),input:structuredClone(input),actual:structuredClone(pending)};
   saveCompleted.disabled=true;pending=null;
   await persist(records,current,[report,...completedJobs]);
  };
  entry.oninput=event=>{if(event.target===name)return;pending=null;saveCompleted.disabled=true;output.replaceChildren();};
  entry.onsubmit=event=>{
   event.preventDefault();
   output.replaceChildren();pending=null;saveCompleted.disabled=true;
   try{
    const values=Object.fromEntries(Object.entries(fields).map(([key,node])=>[key,node.valueAsNumber]));
    const x=compareCompletedJob(input,values),dl=el('dl');
    const dollars=c=>currency.format(c/100);
    line(dl,'Recorded costs',dollars(x.costCents));
    line(dl,'Job profit before unentered costs and taxes',dollars(x.profitCents));
    line(dl,'Profit change from estimate',dollars(x.profitChangeCents));
    line(dl,'Job margin',x.marginPercent===null?'No revenue':fmt.format(x.marginPercent)+'%');
    line(dl,'Profit per paid worker-hour',x.profitPerHourCents===null?'No paid hours':dollars(x.profitPerHourCents));
    line(dl,'Paid hours compared with estimate',Math.abs(x.hoursChange)<0.0005?'On estimate':fmt.format(Math.abs(x.hoursChange))+(x.hoursChange>0?' over':' under'));
    output.append(dl);
    pending=values;saveCompleted.disabled=!ready||busy;
    if(x.largestGap)output.append(el('p',x.largestGap.label+' of '+dollars(x.largestGap.cents)+' was the largest unfavorable difference. Review this item before pricing similar work.'));
   }catch(error){output.textContent=error.message;}
  };
  panel.append(entry,output);
  return panel;
 }
 function renderCompletedSummary(){
  completedSummary.replaceChildren();
  if(!ready){completedSummary.append(el('p','Saved job summary unavailable.'));return;}
  if(!completedJobs.length){completedSummary.append(el('p','Save completed jobs to see profitability and efficiency patterns.'));return;}
  try{
   const x=summarizeCompletedJobs(completedJobs),dl=el('dl'),dollars=c=>currency.format(c/100),percent=v=>v===null?'Unavailable':fmt.format(v)+'%';
   completedSummary.append(el('h4','Recorded job performance'),el('p',x.count+' saved completed job(s). Based on entered amounts only, separate from financial reports and taxes.'));
   for(const [label,value] of [['Actual revenue',dollars(x.revenue)],['Actual costs',dollars(x.costs)],['Actual job profit',dollars(x.profit)],['Estimated job profit',dollars(x.plannedProfit)],['Profit difference',dollars(x.profitChange)],['Actual margin',percent(x.margin)],['Estimated margin',percent(x.plannedMargin)],['Actual paid worker-hours',fmt.format(x.hours)],['Estimated paid worker-hours',fmt.format(x.plannedHours)],['Profit per paid worker-hour',x.profitPerHour===null?'Unavailable (zero hours in one or more jobs)':dollars(x.profitPerHour)],['Jobs with losses',String(x.lossJobs)],['Jobs over estimated hours',String(x.hoursOverJobs)]])line(dl,label,value);
   completedSummary.append(dl);
   if(x.productivity.length){
    completedSummary.append(el('h4','Scope per paid worker-hour'),
     el('p','Estimated scope divided by total estimated or recorded paid hours for the same saved jobs. Includes setup time. Scope is not measured again; different services, site conditions and job sizes may not be comparable. Do not treat this as a production-rate recommendation.'));
    const units={area:['Square-foot jobs','sq ft'],perimeter:['Linear-foot jobs','linear ft'],fixed:['Whole-job estimates','jobs']};
    for(const p of x.productivity){
     const [label,unit]=units[p.basis],rates=el('dl');
     completedSummary.append(el('h5',label),el('p',p.count+' eligible saved job(s); '+p.excluded+' excluded for missing positive scope or paid hours.'));
     if(!p.count){completedSummary.append(el('p','No paid-hour comparison available for this measurement basis.'));continue;}
     line(rates,'Estimated scope',fmt.format(p.scope)+' '+unit);
     line(rates,'Estimated / recorded paid worker-hours',fmt.format(p.plannedHours)+' / '+fmt.format(p.actualHours));
     line(rates,'Estimated scope per estimated paid hour',fmt.format(p.plannedRate)+' '+unit);
     line(rates,'Estimated scope per recorded paid hour',fmt.format(p.actualRate)+' '+unit);
     completedSummary.append(rates);
    }
   }
   if(x.drivers.length){
    completedSummary.append(el('h4','Repeated unfavorable differences'));
    const list=el('ul');
    for(const d of x.drivers)list.append(el('li',d.label+' on '+d.count+' jobs ('+dollars(d.amount)+' in unfavorable differences before offsets). '+d.advice));
    completedSummary.append(list);
   }
   if(x.latest&&x.previous){
    completedSummary.append(el('h4','Recent saved jobs compared with prior saved jobs'),el('p','Latest three versus preceding three by save order. Save dates may differ from completion dates and job scope may differ.'));
    const trend=el('dl');
    line(trend,'Latest three margin',percent(x.latest.margin));line(trend,'Previous three margin',percent(x.previous.margin));
    line(trend,'Latest three actual / estimated hours',fmt.format(x.latest.hours)+' / '+fmt.format(x.latest.plannedHours));
    line(trend,'Previous three actual / estimated hours',fmt.format(x.previous.hours)+' / '+fmt.format(x.previous.plannedHours));
    completedSummary.append(trend);
   }
  }catch{completedSummary.append(el('p','Saved job summary unavailable: recorded totals exceed supported limits.'));}
 }
 function renderSaved(){
  renderCompletedSummary();
  savedList.replaceChildren();completedList.replaceChildren();
  for(const report of completedJobs){
   const row=el('li'),r=compareCompletedJob(report.input,report.actual),remove=el('button','Delete completed job');
   remove.type='button';remove.disabled=busy;
   const dollars=c=>currency.format(c/100);
   const plan=estimateJob(report.input),actual=report.actual,review=el('details'),comparison=el('dl');
   review.append(el('summary','Review saved comparison'),el('p','Estimated / recorded amounts for this saved job, based only on entered data; not a financial ledger.'));
   const amounts=[['Revenue',dollars(plan.revenueCents),currency.format(actual.revenue)],['Labor',dollars(plan.laborCents),currency.format(actual.labor)],
    ['Materials',dollars(plan.materialCents),currency.format(actual.materials)],['Other costs',dollars(plan.otherCents),currency.format(actual.other)],
    ['Total costs',dollars(plan.totalCostCents),dollars(r.costCents)],['Job profit',dollars(plan.profitCents),dollars(r.profitCents)],
    ['Paid worker-hours',fmt.format(plan.paidWorkerHours),fmt.format(actual.hours)],
    ['Job margin',plan.marginPercent===null?'Unavailable':fmt.format(plan.marginPercent)+'%',r.marginPercent===null?'Unavailable':fmt.format(r.marginPercent)+'%']];
   for(const [label,planned,recorded] of amounts)line(comparison,label,planned+' / '+recorded);
   review.append(comparison);
   row.append(el('strong',report.name),el('p','Recorded costs '+dollars(r.costCents)+' · Job profit '+dollars(r.profitCents)+' · Profit change '+dollars(r.profitChangeCents)+' · Paid worker-hours '+fmt.format(report.actual.hours)),review,remove);
   remove.setAttribute('aria-label','Delete completed job '+report.name);
   remove.onclick=()=>{if(!busy&&window.confirm('Delete completed job '+report.name+'?'))void persist(records,current,completedJobs.filter(x=>x.id!==report.id));};
   completedList.append(row);
  }
  for(const record of records){
   const row=el('li'),load=el('button',record.name),remove=el('button','Delete');load.type=remove.type='button';load.disabled=remove.disabled=busy;
   load.onclick=()=>{if(busy)return;if(calculated&&!window.confirm('Replace current estimate inputs?'))return;openRecord(record);};
   remove.setAttribute('aria-label','Delete '+record.name);
   remove.onclick=()=>{if(!busy&&window.confirm('Delete saved estimate '+record.name+'?'))void persist(records.filter(r=>r.id!==record.id),record.id===current?null:current);};
   row.append(load,remove);savedList.append(row);
  }
  applyFilters();
 }
 function syncControls(){exportCompleted.disabled=busy||!ready||!completedJobs.length;refresh.disabled=newRecord.disabled=busy;saveRecord.disabled=busy||!ready||!calculated;renderSaved();}
 function openRecord(record){
  current=record?.id??null;recordName.value=record?.name??'';form.reset();sections.replaceChildren();materials.replaceChildren();sectionRows.length=materialRows.length=0;
  if(record){
   const i=record.input;crew.value=i.crewSize;basis.value=i.laborBasis;rate.value=i.productivity;efficiency.value=i.efficiencyPercent??100;setup.value=i.setupHours??0;labor.value=i.hourlyLaborCost;other.value=i.otherCosts??0;price.value=i.price??0;
   for(const s of i.sections)section(s);for(const m of i.materials)material(m);
  }else{crew.value=1;basis.value='area';rate.value='';efficiency.value=100;setup.value=0;labor.value='';other.value=0;price.value='';}
  invalidate();if(record)form.requestSubmit();
 }
 async function loadSaved(){
  if(busy)return;busy=true;ready=false;syncControls();
  try{
   let doc;try{doc=await customerDocument(workspace,'estimates');}catch(error){if(error.status!==404)throw error;doc={payload:{estimates:[]},revision:0};}
   if(!validEstimatePayload(doc.payload)||!Number.isSafeInteger(doc.revision)||doc.revision<0)throw Error('Invalid saved estimates');
   records=doc.payload.estimates;completedJobs=doc.payload.completedJobs||[];revision=doc.revision;ready=true;
   // Reloading never silently refreshes the revision of an existing edited record.
   openRecord(null);savedStatus.textContent=records.length+' saved estimate(s).';
  }catch{records=[];completedJobs=[];savedStatus.textContent='Saved estimates unavailable.';}
  finally{busy=false;syncControls();}
 }
 async function persist(next,nextCurrent,nextCompleted=completedJobs){
  if(busy||!ready)return;
  if(!validEstimatePayload({estimates:next,completedJobs:nextCompleted})){savedStatus.textContent='Invalid estimate or 50-record limit reached.';return;}
  busy=true;syncControls();
  try{
   const saved=await saveCustomerDocument(workspace,'estimates',{estimates:next,completedJobs:nextCompleted},revision);
   if(!Number.isSafeInteger(saved.revision)||saved.revision!==revision+1)throw Error('Unconfirmed revision');
   records=next;completedJobs=nextCompleted;revision=saved.revision;current=nextCurrent;savedStatus.textContent='Saved estimates updated.';
  }catch{ready=false;savedStatus.textContent='Save not confirmed. Refresh saved estimates before retrying.';}
  finally{busy=false;syncControls();}
 }
 saveRecord.onclick=()=>{
  if(!calculated||busy||!ready)return;const name=recordName.value.trim();if(!name){savedStatus.textContent='Enter an estimate name.';recordName.focus();return;}
  const id=current??crypto.randomUUID(),record={id,name,updatedAt:Date.now(),input:calculated};
  const next=records.filter(r=>r.id!==id);next.unshift(record);void persist(next,id);
 };
 newRecord.onclick=()=>{if(!busy&&window.confirm('Clear current estimate inputs?'))openRecord(null);};
 refresh.onclick=()=>{if(!busy&&window.confirm('Refresh saved estimates and clear current inputs?'))void loadSaved();};
 exportCompleted.onclick=()=>{
  if(busy||!ready||!root.isConnected||!completedJobs.length)return;
  try{
   const blob=new Blob([completedJobsCSV(completedJobs)],{type:'text/csv;charset=utf-8'});
   const url=URL.createObjectURL(blob),link=el('a');
   link.href=url;link.download='businesscheck-completed-jobs.csv';
   try{document.body.append(link);link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
   savedStatus.textContent='Completed jobs CSV prepared.';
  }catch{savedStatus.textContent='Unable to export saved job results.';}
 };
 void loadSaved();
 return {setIndustry(profile,role){
  const starter=industryEstimateStarter(profile,role);
  industryPanel.replaceChildren();industryPanel.hidden=!starter;
  if(!starter)return;
  const button=el('button','Use '+(starter.basis==='area'?'square-foot':'whole-job')+' labor basis');button.type='button';
  industryPanel.append(el('h3',starter.name+' estimating starting point'),el('p',starter.description),button,el('p','Only the labor measurement basis is changed when you choose this option. No production rate, cost or price is assumed.'));
  button.onclick=()=>{if(busy||!root.isConnected)return;if(basis.value===starter.basis){notice.textContent='This labor basis is already selected.';return;}if(rate.value&&!window.confirm('Change the labor basis and clear the entered productivity rate?'))return;basis.value=starter.basis;rate.value='';invalidate();notice.textContent='Labor basis changed. Enter your own productivity rate before calculating.';};
 }};
}
