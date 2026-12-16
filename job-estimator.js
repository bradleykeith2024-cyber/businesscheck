import {estimateJob} from './job-intelligence.js';

export function mountJobEstimator(root){
 const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const field=(label,input)=>{const wrapper=el('label',label+' ');wrapper.style.display='block';wrapper.append(input);return wrapper;};
 function numeric(value,min=0,max=1e9,step='any'){const n=el('input');n.type='number';n.min=String(min);n.max=String(max);n.step=step;n.required=true;n.value=String(value);return n;}
 function choice(options){const n=el('select');for(const [value,label] of options)n.add(new Option(label,value));return n;}
 const basisOptions=[['area','Square feet'],['perimeter','Linear feet'],['fixed','Whole job']];
 const form=el('form'),sections=el('div'),materials=el('div'),result=el('section'),notice=el('p');
 notice.setAttribute('role','status');
 const sectionRows=[],materialRows=[];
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
 function invalidate(){result.replaceChildren();notice.textContent='Calculate to update your estimate.';}
 function section(){const length=numeric('',0.001,100000),width=numeric('',0.001,100000);row(sections,sectionRows,[['Length (ft)',length],['Width (ft)',width]],()=>({length:length.valueAsNumber,width:width.valueAsNumber}));}
 function material(){
  const name=el('input'),unit=el('input'),basis=choice(basisOptions),quantity=numeric('',0),waste=numeric(0,0,1000),size=numeric(1,0.000001),cost=numeric('',0);
  name.required=unit.required=true;name.maxLength=unit.maxLength=160;
  row(materials,materialRows,[['Material name',name],['Unit (e.g. gallon, bag)',unit],['Quantity basis',basis],['Units required per basis unit',quantity],['Waste (%)',waste],['Units per package',size],['Cost per package ($)',cost]],()=>({name:name.value,unit:unit.value,basis:basis.value,quantityPerUnit:quantity.valueAsNumber,wastePercent:waste.valueAsNumber,packageSize:size.valueAsNumber,packageCost:cost.valueAsNumber}));
 }
 const crew=numeric(1,1,1000,'1'),basis=choice(basisOptions),rate=numeric('',0.000001),efficiency=numeric(100,1,100),setup=numeric(0,0,10000),labor=numeric('',0),other=numeric(0),price=numeric('');
 form.append(el('h3','Measurements'),el('p','Use feet. Perimeter is the sum of each rectangle, not the outside boundary of joined sections.'),sections,addSection,el('h3','Labor and crew'),field('Crew size',crew),field('Productivity basis',basis),field('Basis units per worker-hour',rate),field('Expected efficiency (%)',efficiency),field('Setup time for entire crew (hours)',setup),field('Loaded labor cost per worker-hour ($)',labor),el('h3','Materials'),materials,addMaterial,el('h3','Pricing'),field('Other job costs ($)',other),field('Proposed customer price ($)',price),calculate);
 root.replaceChildren(el('h2','Job Intelligence'),el('p','Private planning calculator. Enter your own measured dimensions, production rates and costs. Estimates are not guaranteed outcomes and are not saved or sent to AI.'),form,notice,result);
 const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}),fmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:3});
 function line(dl,key,value){dl.append(el('dt',key),el('dd',value));}
 form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
 addSection.onclick=section;addMaterial.onclick=material;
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
   notice.textContent='Estimate calculated.';
  }catch(error){notice.textContent=error instanceof Error?error.message:'Unable to calculate estimate.';}
 };
}
