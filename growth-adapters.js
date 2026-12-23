import {customerDocument,saveCustomerDocument} from './customer-api.js';
import {summarizeFinances} from './financial-summary.js';
import {emptyGrowth,validGrowthState,validMonth,previousMonth,customerSignals,localDay} from './growth-engine.js';
import {emptyWebsite,validWebsiteDraft} from './website-builder-core.js';
async function read(workspace,key){
 try{const doc=await customerDocument(workspace,key);if(!Number.isSafeInteger(doc.revision)||doc.revision<1)throw Error('Invalid saved revision');return doc;}catch(e){if(e.status===404)return null;throw e;}
}
function localRecord(key,make,validate){
 return {async load(){const revision=localStorage.getItem(key),state=revision===null?make():JSON.parse(revision);if(!validate(state))throw Error('Invalid saved record');return {state,revision};},
 async save(state,revision){if(!validate(state))throw Error('Invalid draft');if(localStorage.getItem(key)!==revision)throw Error('Record changed; reload the tool.');const next=JSON.stringify(state);localStorage.setItem(key,next);return {revision:next};}};
}
function cloudRecord(workspace,key,make,validate){
 return {async load(){const doc=await read(workspace,key),state=doc?doc.payload:make();if(!validate(state))throw Error('Invalid saved record');return {state,revision:doc?.revision||0};},
 async save(state,revision){if(!validate(state))throw Error('Invalid draft');const result=await saveCustomerDocument(workspace,key,state,revision);if(result.revision!==revision+1)throw Error('Save not confirmed');return result;}};
}
const latest=(months,today)=>[...new Set(months)].filter(m=>validMonth(m)&&m<=today.slice(0,7)).sort().pop()||null;
function previewSnapshot(today){
 const data=JSON.parse(localStorage.getItem('bcMonthlyInsightsV1')||'{}'),records=JSON.parse(localStorage.getItem('bcCustomers')||'[]');
 if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(records))throw Error('Invalid preview records');
 const valid=(m,r)=>validMonth(m)&&r?.month===m&&[r.revenue,r.expenses].every(v=>Number.isSafeInteger(v)&&v>=0);
 const period=latest(Object.keys(data).filter(m=>valid(m,data[m])),today),prior=period?previousMonth(period):null;
 return {...customerSignals(records,today),period,revenue:period?data[period].revenue:null,expenses:period?data[period].expenses:null,priorPeriod:prior&&valid(prior,data[prior])?prior:null,priorRevenue:prior&&valid(prior,data[prior])?data[prior].revenue:null};
}
async function cloudSnapshot(workspace,today){
 const [customers,financial,costs]=await Promise.all(['customers','drafts','performance'].map(k=>read(workspace,k)));
 const drafts=financial?.payload??{},performance=costs?.payload??{};
 summarizeFinances(drafts,performance);
 if(customers&&!Array.isArray(customers.payload?.records))throw Error('Invalid customer records');
 const months=[...(drafts.invoices||[]).filter(i=>i.status==='issued').flatMap(i=>(i.payments||[]).map(p=>new Date(p.recordedAt).toISOString().slice(0,7))),...(performance.expenses||[]).map(e=>e.date.slice(0,7))];
 const period=latest(months,today),previous=period?previousMonth(period):null,prior=months.includes(previous)?previous:null;
 const summary=period?summarizeFinances(drafts,performance,period):null;
 return {...customerSignals(customers?.payload.records||[],today),period,revenue:summary?.received??null,expenses:summary?.expenses??null,priorPeriod:prior,priorRevenue:prior?summarizeFinances(drafts,performance,prior).received:null};
}
export const previewGrowth=()=>({...localRecord('bcGrowthV1',emptyGrowth,validGrowthState),snapshot:async(today=localDay())=>previewSnapshot(today)});
export const cloudGrowth=workspace=>({...cloudRecord(workspace,'growth',emptyGrowth,validGrowthState),snapshot:today=>cloudSnapshot(workspace,today)});
export const previewWebsite=()=>localRecord('bcWebsiteBuilderV1',()=>emptyWebsite(),validWebsiteDraft);
export const cloudWebsite=(workspace,profile)=>cloudRecord(workspace,'website',()=>{const d=emptyWebsite(profile);return validWebsiteDraft(d)?d:emptyWebsite({name:d.name});},validWebsiteDraft);
