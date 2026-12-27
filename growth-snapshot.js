// Shared deterministic aggregate snapshot, with no browser or network access.
import {summarizeFinances} from './financial-summary.js';
import {validDay,validMonth,previousMonth,customerSignals,retentionSignals} from './growth-engine.js';
const latest=(months,today)=>[...new Set(months)].filter(m=>validMonth(m)&&m<=today.slice(0,7)).sort().pop()||null;
export function snapshotFromDocuments(customers,financial,costs,today){
 if(!validDay(today))throw Error('Invalid review date');
 const drafts=financial?.payload??{},performance=costs?.payload??{};
 summarizeFinances(drafts,performance);
 if(customers&&!Array.isArray(customers.payload?.records))throw Error('Invalid customer records');
 const months=[...(drafts.invoices||[]).filter(i=>i.status==='issued').flatMap(i=>(i.payments||[]).map(p=>new Date(p.recordedAt).toISOString().slice(0,7))),...(performance.expenses||[]).map(e=>e.date.slice(0,7))];
 const period=latest(months,today),previous=period?previousMonth(period):null,prior=months.includes(previous)?previous:null;
 const summary=period?summarizeFinances(drafts,performance,period):null;
 return {...customerSignals(customers?.payload.records||[],today),retention:customers?retentionSignals(customers.payload.records,today):null,period,revenue:summary?.received??null,expenses:summary?.expenses??null,priorPeriod:prior,priorRevenue:prior?summarizeFinances(drafts,performance,prior).received:null};
}
