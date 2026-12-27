import {summarizeFinances} from './financial-summary.js';

export function monthlyFinancialTrends(drafts,performance,endMonth){
 if(typeof endMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(endMonth))throw Error('Invalid month');
 const [year,month]=endMonth.split('-').map(Number);
 const end=year*12+month-1;
 if(year<1||end-5<12)throw Error('Reporting period out of range');
 return Array.from({length:6},(_,index)=>{
  const offset=end-5+index;
  const key=String(Math.floor(offset/12)).padStart(4,'0')+'-'+String(offset%12+1).padStart(2,'0');
  const {received,expenses,balance}=summarizeFinances(drafts,performance,key);
  return {month:key,received,expenses,balance};
 });
}

export function renderFinancialTrends(root,drafts,performance,endMonth){
 const rows=monthlyFinancialTrends(drafts,performance,endMonth);
 const el=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
 const money=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
 const max=Math.max(1,...rows.flatMap(r=>[r.received,r.expenses]));
 const chart=el('div');chart.setAttribute('aria-hidden','true');
 const table=el('table'),caption=el('caption','Six-month recorded cash flow (USD)'),head=el('thead'),header=el('tr'),body=el('tbody');
 for(const label of ['Month','Payments','Expenses','Net cash flow']){const th=el('th',label);th.scope='col';header.append(th);}
 head.append(header);table.append(caption,head,body);table.style.width='100%';
 for(const r of rows){
  const group=el('div');group.style.marginBottom='12px';group.append(el('strong',r.month));
  for(const [label,value,color] of [['Payments',r.received,'#176b9e'],['Expenses',r.expenses,'#a15e24']]){
   const track=el('div'),bar=el('div');track.style.background='#e6edf3';track.style.height='8px';track.style.borderRadius='4px';bar.style.width=(value/max*100)+'%';bar.style.height='100%';bar.style.background=color;bar.style.borderRadius='4px';track.append(bar);group.append(el('div',label+' '+money(value)),track);
  }
  chart.append(group);
  const tr=el('tr'),th=el('th',r.month);th.scope='row';tr.append(th,...[r.received,r.expenses,r.balance].map(v=>el('td',money(v))));body.append(tr);
 }
 const current=rows[5],previous=rows[4];
 const describe=(label,a,b)=>label+': '+(a===b?'unchanged':money(Math.abs(a-b))+(a>b?' higher':' lower'))+' than the previous month.';
 const comparison=el('p',describe('Payments',current.received,previous.received)+' '+describe('Expenses',current.expenses,previous.expenses)+' Current recorded net cash flow: '+money(current.balance)+'.');
 const scroll=el('div');scroll.style.overflowX='auto';scroll.append(table);
 root.replaceChildren(el('h3','Monthly performance'),el('p','Six calendar months ending in '+endMonth+'. The latest month may be incomplete; zero means no net recorded amount. Payments include any clerical corrections in their original reporting month.'),comparison,chart,scroll);
}
