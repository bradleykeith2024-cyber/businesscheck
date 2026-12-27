import test from 'node:test';
import assert from 'node:assert/strict';
import {businessBriefing,loadBusinessBriefing} from '../business-briefing.js';
import {emptyGrowth} from '../growth-engine.js';
const day='2026-12-26';
const quote=(id,status)=>({id,status,customer:'PRIVATE_CUSTOMER',createdAt:'2026-12-01T10:00:00Z',items:[{description:'PRIVATE_JOB',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000});
const invoice=(id,quoteId,status,paidCents,payments=[],dueDate='2026-12-15')=>({...quote(id,status),quoteId,paidCents,payments,dueDate});
const expense=(id,date,amountCents)=>({id,date,amountCents,category:'Materials and supplies',description:'PRIVATE_EXPENSE',createdAt:date+'T10:00:00Z'});
const completedJob={id:'job1',name:'PRIVATE_COMPLETED_JOB',updatedAt:1,input:{sections:[],materials:[],crewSize:1,laborBasis:'fixed',productivity:1,hourlyLaborCost:25,price:100},actual:{revenue:50,labor:60,materials:5,other:0,hours:2}};
const docs={
 estimates:{estimates:[],completedJobs:[completedJob]},
 customers:{records:[{id:'a',name:'PRIVATE_CUSTOMER',email:'private@example.test',status:'active',followUp:day},{id:'b',status:'prospective',followUp:'2026-12-29'},{id:'c',status:'former',followUp:'2026-12-25'},{id:'d',status:'inactive',followUp:day}]},
 drafts:{quotes:[quote('q1','accepted'),quote('q2','accepted'),quote('q3','draft')],invoices:[invoice('i1','q1','issued',3000,[{amountCents:3000,recordedAt:'2026-12-20T10:00:00Z'}]),invoice('i2','q3','draft',0)]},
 performance:{expenses:[expense('e1','2026-12-24',1500),expense('e2','2026-11-25',4000),expense('e3','2026-10-25',2500)]},
 campaigns:{records:[{id:'campaign',name:'PRIVATE_CAMPAIGN',sent:20,replies:5,converted:2,revenueCents:25000,costCents:1000}]},
 growth:{...emptyGrowth(),goal:{revenueCents:50000,date:'2027-01-01'}}
};
test('local business briefing uses real saved aggregates and excludes contact or business record text',()=>{
 const result=businessBriefing(docs,'owner',day);
 const json=JSON.stringify(result);
 assert.deepEqual(result.missing,[]);
 assert.match(json,/1 due and 1 upcoming/);
 assert.match(json,/1 accepted quotes without an invoice; 1 issued invoices with balances, 1 past a recorded due date/);
 assert.match(json,/\$70\.00/);
 assert.match(json,/\$30\.00 payments less \$15\.00 expenses = \$15\.00/);
 assert.match(json,/\$15\.00 higher/);
 assert.match(json,/\$500\.00 monthly target/);
 assert.match(json,/20 messages, 5 replies, 2 conversions/);
 assert.equal(result.drafts.length,3);
 assert.doesNotMatch(json,/PRIVATE_|private@example\.test/);
});
test('missing, invalid, or inaccessible evidence cannot turn into invented totals',()=>{
 const result=businessBriefing({customers:{records:[{id:'x',followUp:'invalid'}]},drafts:null,performance:{expenses:[]},campaigns:{records:[{id:'c',sent:1,replies:2}]}},'owner',day);
 assert.deepEqual(result.missing,['Customer follow-ups','Quotes and invoices','Completed-job performance','Growth goal','Marketing activity']);
 assert.equal(result.signals.some(s=>s.tool==='reports'),false);
 assert.deepEqual(result.drafts,[]);
 assert.equal(businessBriefing(docs,'member',day),null);
 assert.equal(businessBriefing(docs,'owner','invalid'),null);
});
test('workspace read scope, owner-only goal, missing and stale responses',async()=>{
 const readKeys=[];
 const read=async(workspace,key)=>{assert.equal(workspace,'fictional-workspace');readKeys.push(key);if(key==='customers')throw Object.assign(Error(),{status:404});return {payload:docs[key],revision:key==='performance'?0:1};};
 const result=await loadBusinessBriefing('fictional-workspace','admin',read,day);
 assert.deepEqual(readKeys,['customers','drafts','performance','campaigns','estimates']);
 assert.deepEqual(result.missing,['Customer follow-ups','Expenses']);
 assert.equal(result.signals.some(s=>s.tool==='growth'||s.tool==='reports'),false);
 readKeys.length=0;
 assert.equal(await loadBusinessBriefing('fictional-workspace','viewer',read,day),null);
 assert.deepEqual(readKeys,[]);
});

test('legacy campaigns without saved spend retain counts without assuming zero cost',()=>{
 const result=businessBriefing({...docs,campaigns:{records:[{id:'legacy',name:'PRIVATE_LEGACY',sent:10,replies:1,converted:0,revenueCents:100}]}},'admin',day);
 const signal=result.signals.find(s=>s.tool==='campaigns');
 assert.match(signal.evidence,/1 missing spend/);assert.match(signal.evidence,/0 recorded revenue below campaign spend/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_LEGACY/);
 assert.ok(!result.missing.includes('Marketing activity'));
});

test('briefing prioritizes verified completed job issues, excludes identifiers and keeps finance separate',()=>{
 const r=businessBriefing(docs,'owner',day);
 const jobs=r.signals.find(s=>s.tool==='estimate');
 assert.equal(r.signals[2],jobs);
 assert.match(jobs.evidence,/1 recorded losses; 1 exceeded estimated paid hours/);
 assert.match(jobs.evidence,/-\$90\.00/);
 assert.match(jobs.evidence,/do not establish overall business profit/);
 assert.match(jobs.action,/scope, pricing or crew/);
 assert.doesNotMatch(JSON.stringify(r),/PRIVATE_COMPLETED_JOB|job1/);
 assert.match(r.signals.find(s=>s.title==='Recorded cash-flow snapshot').evidence,/\$15\.00 recorded net cash flow/);
 const invalid=businessBriefing({...docs,estimates:{estimates:[],completedJobs:[{...completedJob,actual:{...completedJob.actual,hours:-1}}]}},'admin',day);
 assert.ok(invalid.missing.includes('Completed-job performance'));
 assert.ok(!invalid.signals.some(s=>s.tool==='estimate'));
 const empty=businessBriefing({...docs,estimates:{estimates:[],completedJobs:[]}},'owner',day);
 assert.match(empty.signals.find(s=>s.tool==='estimate').evidence,/No completed-job snapshots are saved/);
 assert.ok(!empty.missing.includes('Completed-job performance'));
});
