import {customerDocument} from './customer-api.js';
import {summarizeFinances} from './financial-summary.js';

export function mountFinancialReport(root,workspace){
 const el=(tag,value)=>{const n=document.createElement(tag);if(value)n.textContent=value;return n;};
 const month=el('input'),label=el('label','Report month (blank = all time) '),reload=el('button','Refresh report'),status=el('p'),results=el('dl'),categories=el('ul');
 month.type='month';label.append(month);reload.type='button';status.setAttribute('role','status');
 const help=el('p','Recorded invoice payments minus recorded expenses. Not verified bank balances, tax profit or a complete accounting statement. Outstanding invoices are current all-time balances. Payment months use UTC.');
 root.replaceChildren(el('h2','Financial report'),help,label,reload,status,results,categories);
 let records=null,busy=false;
 const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
 function render(){
  results.replaceChildren();categories.replaceChildren();
  if(!records)return;
  try{
   const summary=summarizeFinances(records[0],records[1],month.value);
   for(const [name,value] of [['Recorded payments',summary.received],['Recorded expenses',summary.expenses],['Net recorded cash flow',summary.balance],['Outstanding invoices (all time)',summary.outstanding]]){
    results.append(el('dt',name),el('dd',money(value)));
   }
   for(const [name,value] of Object.entries(summary.categories).sort((a,b)=>b[1]-a[1]))categories.append(el('li',name+': '+money(value)));
   status.textContent='Report period: '+(month.value||'All time')+'. Snapshot from last refresh.';
  }catch{results.replaceChildren();categories.replaceChildren();status.textContent='Unable to calculate totals from these records.';}
 }
 async function read(key){
  try{return (await customerDocument(workspace,key)).payload;}catch(error){if(error.status===404)return {};throw error;}
 }
 async function load(){
  if(busy)return;busy=true;reload.disabled=true;month.disabled=true;records=null;results.replaceChildren();categories.replaceChildren();status.textContent='Loading financial records…';
  try{records=await Promise.all([read('drafts'),read('performance')]);render();}
  catch{status.textContent='Unable to load financial records. Refresh to retry.';}
  finally{busy=false;reload.disabled=false;month.disabled=false;}
 }
 month.onchange=render;reload.onclick=load;void load();
}
