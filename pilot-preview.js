// Public, fictional-only demos. No storage or API calls.
import {industryGuideOptions,industryStarterGuide} from './onboarding-personalization.js';
const publicTools=['quotes','jobs','customers','estimate','contracts','campaigns','reports'];
export function publicIndustryExample(industry){
 if(!industryGuideOptions().includes(industry))return null;
 return industryStarterGuide({industry},'owner',publicTools);
}
export function mountIndustryExample(root){
 const select=root.querySelector('#industry-demo-select'),heading=root.querySelector('#industry-demo-heading'),list=root.querySelector('#industry-demo-steps');
 if(!select||!heading||!list)return;
 const doc=root.ownerDocument;
 select.replaceChildren(...industryGuideOptions().map(name=>{
  const option=doc.createElement('option');option.value=name;option.textContent=name;return option;
 }));
 function update(){
  const example=publicIndustryExample(select.value);
  if(!example)return;
  heading.textContent=example.name+' workflow';
  list.replaceChildren(...example.tools.map(tool=>{
   const item=doc.createElement('li'),strong=doc.createElement('strong');
   strong.textContent=tool.label;
   item.append(strong,doc.createTextNode(' — '+tool.description));
   return item;
  }));
 }
 select.value='Cleaning';
 select.addEventListener('change',update);
 update();
 select.disabled=false;
}
const samples=Object.freeze({
 cleaning:Object.freeze(['3','30','15','150']),
 lawn:Object.freeze(['2.5','28','20','140']),
 repair:Object.freeze(['6','35','175','550'])
});
// Read fixed-point amounts rather than accepting exponential notation or silently
// truncating malformed inputs. The UI inputs use identical upper bounds.
function fixed2(value,max){
 if(typeof value!=='string'||value.length>12||!/^\d+(?:\.\d{1,2})?$/.test(value))return null;
 const [whole,fraction='']=value.split('.');
 const scaled=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return Number.isSafeInteger(scaled)&&scaled<=max*100?scaled:null;
}
export function calculateSampleQuote(input){
 if(!input||typeof input!=='object')return null;
 const {hours,rate,materials,price}=input;
 const h=fixed2(hours,1000),r=fixed2(rate,10000),m=fixed2(materials,1000000),p=fixed2(price,1000000);
 if([h,r,m,p].some(v=>v===null))return null;
 const labor=Math.round(h*r/100),cost=labor+m;
 return {labor,cost,remaining:p-cost};
}
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
export function mountSampleQuote(root){
 const fields=['hours','rate','materials','price'].map(key=>root.querySelector('#demo-'+key));
 const scenario=root.querySelector('#demo-scenario'),error=root.querySelector('#demo-error');
 const result=['labor','cost','remaining'].map(key=>root.querySelector('#demo-'+key));
 if(!scenario||!error||[...fields,...result].some(v=>!v))return;
 function update(){
  const [hours,rate,materials,price]=fields.map(field=>field.value);
  const calculated=calculateSampleQuote({hours,rate,materials,price});
  error.hidden=calculated!==null;
  fields.forEach((field,i)=>field.setAttribute('aria-invalid',String(fixed2(field.value,[1000,10000,1000000,1000000][i])===null)));
  for(const [i,key] of ['labor','cost','remaining'].entries())result[i].textContent=calculated?money.format(calculated[key]/100):'—';
  result[2].classList.toggle('positive',!!calculated&&calculated.remaining>0);
  result[2].classList.toggle('negative',!!calculated&&calculated.remaining<0);
 }
 for(const field of fields){field.disabled=false;field.addEventListener('input',update);}
 scenario.disabled=false;
 scenario.addEventListener('change',()=>{
  const values=Object.hasOwn(samples,scenario.value)?samples[scenario.value]:null;
  if(!values)return;
  fields.forEach((field,i)=>{field.value=values[i];});
  update();
 });
 update();
}
if(typeof document!=='undefined'){
 const root=document.querySelector('#quote-demo');
 if(root)mountSampleQuote(root);
 const industryRoot=document.querySelector('#industry-demo');
 if(industryRoot)mountIndustryExample(industryRoot);
}
