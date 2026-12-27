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
