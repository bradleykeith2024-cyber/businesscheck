// Planning estimates only: all production rates and costs must be supplied by the business.
function number(value,name,min=0,max=1e9){
 if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw Error('Invalid '+name);
 return value;
}
function money(value,name){return number(value,name,0,1e9);}
function cents(value){const result=Math.round((value+Number.EPSILON)*100);if(!Number.isSafeInteger(result))throw Error('Estimate exceeds supported range');return result;}
function list(value,name,max=100){if(!Array.isArray(value)||value.length>max)throw Error('Invalid '+name);return value;}
function label(value,name){if(typeof value!=='string'||!value.trim()||value.length>160)throw Error('Invalid '+name);return value.trim();}

export function estimateMeasurements(sections){
 let area=0,perimeter=0;
 const details=list(sections,'sections').map(section=>{
  const length=number(section.length,'length',0.001,100000),width=number(section.width,'width',0.001,100000);
  const a=length*width,p=2*(length+width);area+=a;perimeter+=p;
  return {length,width,area:a,perimeter:p};
 });
 return {area,perimeter,sections:details};
}
export function estimateJob(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid job estimate');
 const measurements=estimateMeasurements(input.sections??[]);
 const quantities={area:measurements.area,perimeter:measurements.perimeter,fixed:1};
 const crew=number(input.crewSize,'crew size',1,1000);
 if(!Number.isInteger(crew))throw Error('Crew size must be a whole number');
 const basis=input.laborBasis??'area';
 if(!Object.hasOwn(quantities,basis))throw Error('Invalid labor basis');
 const rate=number(input.productivity,'productivity',0.000001,1e9);
 const efficiency=number(input.efficiencyPercent??100,'efficiency',1,100)/100;
 const setup=number(input.setupHours??0,'setup hours',0,10000);
 const productiveWorkerHours=quantities[basis]/rate;
 const elapsedHours=productiveWorkerHours/(crew*efficiency)+setup;
 const paidWorkerHours=elapsedHours*crew;
 const laborCents=cents(paidWorkerHours*money(input.hourlyLaborCost,'hourly labor cost'));
 let materialCents=0;
 const materials=list(input.materials??[],'materials').map(item=>{
  const name=label(item.name,'material name'),unit=label(item.unit,'material unit');
  if(!Object.hasOwn(quantities,item.basis))throw Error('Invalid material basis');
  const quantityPerUnit=number(item.quantityPerUnit,'material quantity',0,1e9);
  const waste=number(item.wastePercent??0,'material waste',0,1000)/100;
  const packageSize=number(item.packageSize??1,'package size',0.000001,1e9);
  const requiredQuantity=quantities[item.basis]*quantityPerUnit*(1+waste);
  // Tolerate tiny binary rounding error at an exact package boundary.
  const ratio=requiredQuantity/packageSize;
  const packages=Math.ceil(ratio>0&&Math.abs(ratio-Math.round(ratio))<=Number.EPSILON*Math.max(1,ratio)*4?Math.round(ratio):ratio);
  if(!Number.isSafeInteger(packages)||packages<0)throw Error('Material quantity exceeds supported range');
  const purchasedQuantity=packages*packageSize,costCents=cents(packages*money(item.packageCost,'material package cost'));
  materialCents+=costCents;
  if(!Number.isSafeInteger(materialCents))throw Error('Material total exceeds supported range');
  return {name,unit,requiredQuantity,purchasedQuantity,packages,costCents};
 });
 const otherCents=cents(money(input.otherCosts??0,'other costs')),revenueCents=cents(money(input.price??0,'job price'));
 const totalCostCents=laborCents+materialCents+otherCents;
 if(!Number.isSafeInteger(totalCostCents))throw Error('Job total exceeds supported range');
 const profitCents=revenueCents-totalCostCents;
 return {measurements,crewSize:crew,elapsedHours,paidWorkerHours,productiveWorkerHours,materials,laborCents,materialCents,otherCents,totalCostCents,revenueCents,profitCents,marginPercent:revenueCents?profitCents/revenueCents*100:null};
}

export function compareCrews(input,maxCrew,targetHours=null){
 number(maxCrew,'maximum crew size',1,100);
 if(!Number.isInteger(maxCrew))throw Error('Maximum crew size must be a whole number');
 if(targetHours!==null)number(targetHours,'target duration',0.001,1e9);
 const scenarios=Array.from({length:maxCrew},(_,i)=>{
  const e=estimateJob({...input,crewSize:i+1});
  return {crewSize:e.crewSize,elapsedHours:e.elapsedHours,paidWorkerHours:e.paidWorkerHours,laborCents:e.laborCents,totalCostCents:e.totalCostCents,profitCents:e.profitCents,meetsTarget:targetHours===null?null:e.elapsedHours<=targetHours};
 });
 const eligible=targetHours===null?scenarios:scenarios.filter(s=>s.meetsTarget);
 const lowestCost=eligible.reduce((best,s)=>!best||s.totalCostCents<best.totalCostCents||(s.totalCostCents===best.totalCostCents&&s.crewSize<best.crewSize)?s:best,null);
 return {scenarios,lowestCost,targetHours};
}
export function priceForMargin(totalCostCents,targetMarginPercent){
 if(!Number.isSafeInteger(totalCostCents)||totalCostCents<0)throw Error('Invalid total cost');
 number(targetMarginPercent,'target margin',0,99.99);
 // Use basis points and integer ceiling to guarantee the requested margin.
 const bp=Math.round(targetMarginPercent*100);
 if(Math.abs(bp/100-targetMarginPercent)>1e-9)throw Error('Use at most two decimal places for margin');
 const divisor=BigInt(10000-bp),price=(BigInt(totalCostCents)*10000n+divisor-1n)/divisor;
 if(price>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Price exceeds supported range');
 return {priceCents:Number(price),profitCents:Number(price)-totalCostCents,marginPercent:price===0n?null:(Number(price)-totalCostCents)/Number(price)*100};
}

// Compare the same scope of work. Actual amounts are entered separately from forecasts.
export function compareCompletedJob(input,actual){
 const plan=estimateJob(input);
 function amount(key){
  const value=money(actual?.[key],key);
  const rounded=cents(value);
  if(rounded/100!==value)throw Error('Use at most two decimal places for amounts.');
  return rounded;
 }
 const revenue=amount('revenue'),labor=amount('labor'),materials=amount('materials'),other=amount('other');
 const cost=labor+materials+other,profit=revenue-cost;
 const hours=number(actual?.hours,'paid worker-hours');
 if(hours>0&&hours<0.001)throw Error('Enter at least 0.001 hours or zero.');
 const drivers=[
  ['Revenue shortfall',plan.revenueCents-revenue],
  ['Extra labor cost',labor-plan.laborCents],
  ['Extra material cost',materials-plan.materialCents],
  ['Extra other costs',other-plan.otherCents]
 ];
 const largest=drivers.filter(([,gap])=>gap>0).sort((a,b)=>b[1]-a[1])[0];
 return {
  costCents:cost,profitCents:profit,profitChangeCents:profit-plan.profitCents,
  marginPercent:revenue?100*profit/revenue:null,
  hoursChange:hours-plan.paidWorkerHours,
  profitPerHourCents:hours?Math.round(profit/hours):null,
  largestGap:largest?{label:largest[0],cents:largest[1]}:null
 };
}

// Summaries describe only the explicitly saved completed-job snapshots.
export function summarizeCompletedJobs(reports){
 if(!Array.isArray(reports)||reports.length>50)throw Error('Invalid completed jobs');
 const ids=new Set();
 const rows=reports.map(r=>{
  if(!r||typeof r.id!=='string'||ids.has(r.id)||!Number.isSafeInteger(r.updatedAt)||r.updatedAt<0)throw Error('Invalid completed job');
  ids.add(r.id);
  const p=estimateJob(r.input),a=r.actual;
  compareCompletedJob(r.input,a);
  return {id:r.id,savedAt:r.updatedAt,basis:r.input.laborBasis??'area',plan:p,actual:{revenue:cents(a.revenue),labor:cents(a.labor),materials:cents(a.materials),other:cents(a.other),hours:a.hours}};
 });
 function total(values){
  let n=0;for(const v of values){n+=v;if(!Number.isSafeInteger(n))throw Error('Completed job totals exceed supported range');}return n;
 }
 function group(entries){
  const revenue=total(entries.map(r=>r.actual.revenue));
  const plannedRevenue=total(entries.map(r=>r.plan.revenueCents));
  const costs=total(entries.map(r=>total([r.actual.labor,r.actual.materials,r.actual.other])));
  const plannedCosts=total(entries.map(r=>r.plan.totalCostCents));
  const profit=total([revenue,-costs]),plannedProfit=total([plannedRevenue,-plannedCosts]);
  const hours=entries.reduce((n,r)=>n+r.actual.hours,0),plannedHours=entries.reduce((n,r)=>n+r.plan.paidWorkerHours,0);
  if(!Number.isFinite(hours)||!Number.isFinite(plannedHours))throw Error('Completed job hours exceed supported range');
  return {count:entries.length,revenue,costs,profit,plannedProfit,profitChange:total([profit,-plannedProfit]),
   margin:revenue?profit/revenue*100:null,plannedMargin:plannedRevenue?plannedProfit/plannedRevenue*100:null,hours,plannedHours,
   profitPerHour:hours&&entries.every(r=>r.actual.hours>0)?Math.round(profit/hours):null,
   lossJobs:entries.filter(r=>r.actual.revenue<r.actual.labor+r.actual.materials+r.actual.other).length,
   hoursOverJobs:entries.filter(r=>r.actual.hours-r.plan.paidWorkerHours>0.0005).length};
 }
 const drivers=[
  ['Revenue below estimate',r=>r.plan.revenueCents-r.actual.revenue,'Review scope changes and customer pricing.'],
  ['Labor above estimate',r=>r.actual.labor-r.plan.laborCents,'Review crew hours, setup time and loaded labor rates.'],
  ['Materials above estimate',r=>r.actual.materials-r.plan.materialCents,'Review measured quantities, packaging, waste and supplier prices.'],
  ['Other costs above estimate',r=>r.actual.other-r.plan.otherCents,'Review travel, equipment and overhead assumptions.']
 ].map(([label,delta,advice])=>({label,count:rows.filter(r=>delta(r)>0).length,amount:total(rows.map(r=>Math.max(0,delta(r)))),advice}))
  .filter(d=>d.count>=2).sort((a,b)=>b.count-a.count||b.amount-a.amount);
 const ordered=[...rows].sort((a,b)=>b.savedAt-a.savedAt||a.id.localeCompare(b.id));
 const latest=ordered.length>=6?group(ordered.slice(0,3)):null;
 const previous=ordered.length>=6?group(ordered.slice(3,6)):null;
 // Compare like measurement bases only, weighting by total paid hours.
 // The quantity is estimated scope, not a separately measured actual output.
 const productivity=['area','perimeter','fixed'].map(basis=>{
  const candidates=rows.filter(r=>r.basis===basis);
  const scope=r=>basis==='area'?r.plan.measurements.area:basis==='perimeter'?r.plan.measurements.perimeter:1;
  const eligible=candidates.filter(r=>scope(r)>0&&r.plan.paidWorkerHours>0&&r.actual.hours>0);
  const measuredScope=eligible.reduce((sum,r)=>sum+scope(r),0);
  const planned=eligible.reduce((sum,r)=>sum+r.plan.paidWorkerHours,0),actual=eligible.reduce((sum,r)=>sum+r.actual.hours,0);
  return {basis,count:eligible.length,excluded:candidates.length-eligible.length,scope:measuredScope,plannedHours:planned,actualHours:actual,
   plannedRate:eligible.length?measuredScope/planned:null,actualRate:eligible.length?measuredScope/actual:null};
 }).filter(x=>x.count||x.excluded);
 return {...group(rows),drivers,latest,previous,productivity};
}


// Private, user-initiated spreadsheet export. Values are derived from the same
// saved snapshots as the on-screen comparison; no invoice or bank records.
export function completedJobsCSV(reports){
 summarizeCompletedJobs(reports);
 const cell=value=>{
  let s=String(value??'');
  if(typeof value==='string'&&/^[\s\uFEFF]*[=+\-@]/u.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
 };
 const rows=[['Job name','Saved at (UTC)','Estimated revenue (USD)','Recorded revenue (USD)','Estimated costs (USD)','Recorded costs (USD)','Estimated profit (USD)','Recorded profit (USD)','Profit difference (USD)','Estimated paid worker-hours','Recorded paid worker-hours','Recorded margin (%)','Profit per paid worker-hour (USD)']];
 for(const r of [...reports].sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id))){
  const name=label(r.name,'job name'),date=new Date(r.updatedAt);
  if(!Number.isFinite(date.getTime()))throw Error('Invalid saved date');
  const p=estimateJob(r.input),a=compareCompletedJob(r.input,r.actual);
  rows.push([name,date.toISOString(),...[
   p.revenueCents,cents(r.actual.revenue),p.totalCostCents,a.costCents,p.profitCents,a.profitCents,a.profitChangeCents
  ].map(v=>v/100),p.paidWorkerHours,r.actual.hours,a.marginPercent,a.profitPerHourCents===null?'':a.profitPerHourCents/100]);
 }
 return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}


// Quote preparation transfers only the calculated proposed price, never costs,
// customer details, internal labels, or a saved record. Quote entry has a $1m cap.
export function validEstimateQuoteDraft(draft){
 return !!draft&&typeof draft==='object'&&!Array.isArray(draft)&&Object.keys(draft).length===1&&Object.hasOwn(draft,'priceCents')&&Number.isSafeInteger(draft.priceCents)&&draft.priceCents>0&&draft.priceCents<=100000000;
}
export function quoteDraftFromEstimate(input){
 try{
  const estimate=estimateJob(input);
  if(!estimate.measurements.sections.length&&((input.laborBasis??'area')!=='fixed'||(input.materials??[]).some(m=>m.basis!=='fixed')))return null;
  const draft={priceCents:estimate.revenueCents};
  return validEstimateQuoteDraft(draft)?draft:null;
 }catch{return null;}
}


// Search the currently loaded private list only. A query never leaves the browser.
export function matchesSavedJobName(record,query=''){
 if(typeof record?.name!=='string'||typeof query!=='string')return false;
 const name=record.name.toLowerCase();
 return query.trim().toLowerCase().split(/\s+/).every(term=>name.includes(term));
}
