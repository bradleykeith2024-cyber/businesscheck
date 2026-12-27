import {customerDocument} from './customer-api.js';
import {summarizeFinances} from './financial-summary.js';
import {financialSummaryCSV,financialTransactionsCSV} from './financial-export.js';
import {renderFinancialTrends} from './financial-trends.js';

export function mountFinancialReport(root,workspace){
 const el=(tag,value)=>{const n=document.createElement(tag);if(value)n.textContent=value;return n;};
 const month=el('input'),label=el('label','Report month (blank = all time) '),reload=el('button','Refresh report'),status=el('p'),results=el('dl'),categories=el('ul');
 month.type='month';label.append(month);reload.type='button';status.setAttribute('role','status');
 const help=el('p','Recorded invoice payments minus recorded expenses. Not verified bank balances, tax profit or a complete accounting statement. Outstanding invoices are current all-time balances. Payment months use UTC. Clerical payment corrections reduce the original reporting month and remain visible in the transaction export; no actual refund is made.');
 const exportSummary=el('button','Download summary CSV'),exportTransactions=el('button','Download transactions CSV');
 exportSummary.type=exportTransactions.type='button';exportSummary.disabled=exportTransactions.disabled=true;
 const trends=el('section');
 root.replaceChildren(el('h2','Financial report'),help,label,reload,exportSummary,exportTransactions,status,results,categories,trends);
 let records=null,busy=false;
 const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
 function render(){
  results.replaceChildren();categories.replaceChildren();trends.replaceChildren();exportSummary.disabled=exportTransactions.disabled=true;
  if(!records)return;
  try{
   const summary=summarizeFinances(records[0],records[1],month.value);
   for(const [name,value] of [['Recorded payments',summary.received],['Recorded expenses',summary.expenses],['Net recorded cash flow',summary.balance],['Outstanding invoices (all time)',summary.outstanding]]){
    results.append(el('dt',name),el('dd',money(value)));
   }
   for(const [name,value] of Object.entries(summary.categories).sort((a,b)=>b[1]-a[1]))categories.append(el('li',name+': '+money(value)));
   status.textContent='Report period: '+(month.value||'All time')+'. Snapshot from last refresh.';exportSummary.disabled=exportTransactions.disabled=false;
   try{renderFinancialTrends(trends,records[0],records[1],month.value||new Date().toISOString().slice(0,7));}catch{trends.textContent='Monthly comparison is unavailable for this reporting period.';}
  }catch{results.replaceChildren();categories.replaceChildren();status.textContent='Unable to calculate totals from these records.';}
 }
 async function read(key){
  try{return (await customerDocument(workspace,key)).payload;}catch(error){if(error.status===404)return {};throw error;}
 }
 async function load(){
  if(busy)return;busy=true;reload.disabled=true;month.disabled=true;records=null;exportSummary.disabled=exportTransactions.disabled=true;results.replaceChildren();categories.replaceChildren();trends.replaceChildren();status.textContent='Loading financial records…';
  try{records=await Promise.all([read('drafts'),read('performance')]);render();}
  catch{status.textContent='Unable to load financial records. Refresh to retry.';}
  finally{busy=false;reload.disabled=false;month.disabled=false;}
 }
 function download(kind,makeCSV){
  if(busy||!records)return;
  try{const blob=new Blob(['\uFEFF',makeCSV(records[0],records[1],month.value)],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=el('a');a.href=url;a.download='businesscheck-'+kind+'-'+(month.value||'all-time')+'.csv';root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch{status.textContent='Unable to export this report. Refresh and retry.';}
 }
 exportSummary.onclick=()=>download('summary',financialSummaryCSV);exportTransactions.onclick=()=>download('transactions',financialTransactionsCSV);
 month.onchange=render;reload.onclick=load;void load();
}
