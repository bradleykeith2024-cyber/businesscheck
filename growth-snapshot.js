// Shared deterministic aggregate snapshot, with no browser or network access.
import {summarizeCompletedJobs} from './job-intelligence.js';
import {validEstimatePayload} from './server-preparation/estimate-validation.js';
import {summarizeFinances} from './financial-summary.js';
import {validDay,validMonth,previousMonth,customerSignals,retentionSignals,campaignSignals} from './growth-engine.js';
const latest=(months,today)=>[...new Set(months)].filter(m=>validMonth(m)&&m<=today.slice(0,7)).sort().pop()||null;
export function completedJobSignals(estimates){
 if(!estimates||!validEstimatePayload(estimates.payload))return null;
 try{
  const x=summarizeCompletedJobs(estimates.payload.completedJobs||[]);
  if(!x.count)return null;
  const strongest=x.drivers[0];
  return {count:x.count,lossJobs:x.lossJobs,hoursOverJobs:x.hoursOverJobs,profitChange:x.profitChange,...(strongest?{driver:{label:strongest.label,count:strongest.count,amount:strongest.amount}}:{})};
 }catch{return null;}
}
export function snapshotFromDocuments(customers,financial,costs,today,estimates=null,campaigns=null){
 if(!validDay(today))throw Error('Invalid review date');
 const drafts=financial?.payload??{},performance=costs?.payload??{};
 summarizeFinances(drafts,performance);
 if(customers&&!Array.isArray(customers.payload?.records))throw Error('Invalid customer records');
 const months=[...(drafts.invoices||[]).filter(i=>i.status==='issued').flatMap(i=>(i.payments||[]).map(p=>new Date(p.recordedAt).toISOString().slice(0,7))),...(performance.expenses||[]).map(e=>e.date.slice(0,7))];
 const period=latest(months,today),previous=period?previousMonth(period):null,prior=months.includes(previous)?previous:null;
 const financeKnown=Array.isArray(financial?.payload?.invoices)&&Array.isArray(costs?.payload?.expenses);
 const summary=period&&financeKnown?summarizeFinances(drafts,performance,period):null;
 return {jobs:completedJobSignals(estimates),campaigns:campaignSignals(campaigns?.payload),...customerSignals(customers?.payload.records??null,today),retention:customers?retentionSignals(customers.payload.records,today):null,period,revenue:summary?.received??null,expenses:summary?.expenses??null,priorPeriod:prior,priorRevenue:prior&&financeKnown?summarizeFinances(drafts,performance,prior).received:null};
}
