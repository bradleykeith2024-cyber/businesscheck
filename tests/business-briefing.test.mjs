import test from 'node:test';
import assert from 'node:assert/strict';
import {businessBriefing,loadBusinessBriefing,scheduledJobSignals} from '../business-briefing.js';
import {emptyGrowth} from '../growth-engine.js';
const day='2026-12-26';
const quote=(id,status)=>({id,status,customer:'PRIVATE_CUSTOMER',createdAt:'2026-12-01T10:00:00Z',items:[{description:'PRIVATE_JOB',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000});
const invoice=(id,quoteId,status,paidCents,payments=[],dueDate='2026-12-15')=>({...quote(id,status),quoteId,paidCents,payments,dueDate});
const expense=(id,date,amountCents)=>({id,date,amountCents,category:'Materials and supplies',description:'PRIVATE_EXPENSE',createdAt:date+'T10:00:00Z'});
const completedJob={id:'job1',name:'PRIVATE_COMPLETED_JOB',updatedAt:1,input:{sections:[],materials:[],crewSize:1,laborBasis:'fixed',productivity:1,hourlyLaborCost:25,price:100},actual:{revenue:50,labor:60,materials:5,other:0,hours:2}};
const docs={
 schedule:[{month:'2026-12',result:{jobs:[],truncated:false}},{month:'2027-01',result:{jobs:[],truncated:false}}],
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
 assert.deepEqual(result.missing,['Customer follow-ups','Quotes and invoices','Completed-job performance','Growth goal','Marketing activity','Job schedule']);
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
 assert.deepEqual(result.missing,['Customer follow-ups','Expenses','Job schedule']);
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

test('schedule evidence spans a month boundary and never reveals job or staff details',async()=>{
 const job=(id,scheduled_date,status,assigned_account_id)=>({id,scheduled_date,status,assigned_account_id,title:'PRIVATE_JOB_TITLE',location:'PRIVATE_LOCATION',instructions:'PRIVATE_INSTRUCTIONS'});
 const pages=[
  {month:'2026-12',result:{truncated:false,jobs:[job('a','2026-12-25','in_progress','PRIVATE_EMPLOYEE'),job('b',day,'scheduled',null),job('c','2026-12-30','scheduled','PRIVATE_EMPLOYEE'),job('d','2026-12-25','completed',null)]}},
  {month:'2027-01',result:{truncated:false,jobs:[job('e','2027-01-02','scheduled',null),job('f','2027-01-03','scheduled',null),job('g','2027-01-01','cancelled',null)]}}
 ];
 const expected={monthActive:3,today:1,upcoming:2,pastThisMonth:1,unassigned:2,through:'2027-01-02'};
 assert.deepEqual(scheduledJobSignals(pages,day),expected);
 const result=businessBriefing({...docs,schedule:pages},'owner',day);
 assert.equal(result.signals[0].tool,'jobs');assert.match(result.signals[0].action,/past their recorded date this month/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_EMPLOYEE|PRIVATE_JOB_TITLE|PRIVATE_LOCATION|PRIVATE_INSTRUCTIONS/);
 const months=[];
 const readJobs=async(workspace,month)=>{assert.equal(workspace,'w');months.push(month);return pages.find(p=>p.month===month).result;};
 const loaded=await loadBusinessBriefing('w','admin',async(_,key)=>({payload:docs[key],revision:1}),day,readJobs);
 assert.deepEqual(months,['2026-12','2027-01']);assert.deepEqual(loaded.signals[0],result.signals[0]);
 for(const bad of [[pages[0]], [pages[0],{...pages[1],result:{...pages[1].result,truncated:true}}], [pages[0],{...pages[1],result:{...pages[1].result,jobs:[job('a','2027-01-01','scheduled',null)]}}], [pages[0],{...pages[1],result:{...pages[1].result,jobs:[job('z','2026-12-31','scheduled',null)]}}]])assert.equal(scheduledJobSignals(bad,day),null);
 const unavailable=await loadBusinessBriefing('w','admin',async(_,key)=>({payload:docs[key],revision:1}),day,async()=>{throw Error('Unavailable');});
 assert.ok(unavailable.missing.includes('Job schedule'));assert.ok(!unavailable.signals.some(s=>s.tool==='jobs'));
 months.length=0;
 assert.equal(await loadBusinessBriefing('w','member',async()=>{throw Error('Unexpected document read');},day,readJobs),null);
 assert.deepEqual(months,[]);
});

test('partial financial documents cannot imply zero receipts, expenses, or invoice balances',()=>{
 for(const drafts of [{},{quotes:[]},{invoices:[]}]){
  const result=businessBriefing({...docs,drafts},'owner',day);
  assert.ok(result.missing.includes('Quotes and invoices'));
  assert.ok(result.missing.includes('Goal progress'));
  assert.ok(!result.signals.some(s=>s.tool==='quotes'||s.tool==='reports'));
 }
 const result=businessBriefing({...docs,performance:{}},'owner',day);
 assert.ok(result.missing.includes('Expenses'));
 assert.ok(!result.signals.some(s=>s.tool==='finances'||s.tool==='reports'));
 const explicit=businessBriefing({...docs,drafts:{quotes:[],invoices:[]},performance:{expenses:[]}},'owner',day);
 assert.ok(!explicit.missing.includes('Quotes and invoices'));
 assert.ok(!explicit.missing.includes('Expenses'));
 assert.match(explicit.signals.find(s=>s.title==='Recorded cash-flow snapshot').evidence,/\$0\.00 payments less \$0\.00 expenses/);
});


test('daily briefing shares CRM date counts without assuming booked or missed jobs',()=>{
 const records=[{id:'a',status:'active',name:'PRIVATE_SERVICE_CUSTOMER',nextService:'2026-12-25'},{id:'b',status:'prospective',nextService:day},{id:'c',status:'active',nextService:'2027-01-02'},{id:'d',status:'former',nextService:day},{id:'e',status:'active',nextService:'bad'},{id:'f',status:'active'}];
 const result=businessBriefing({...docs,customers:{records}},'owner',day);
 const signal=result.signals.find(s=>s.title==='Customer service dates');
 assert.match(signal.evidence,/1 past recorded next service dates, 1 today, 1 in the next seven days, 0 later; 1 missing and 1 invalid/);
 assert.match(signal.evidence,/not scheduled jobs or proof of missed services/);
 assert.match(signal.action,/Review past or invalid/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SERVICE_CUSTOMER/);
 assert.ok(!businessBriefing({...docs,customers:null},'admin',day).signals.some(s=>s.title==='Customer service dates'));
});
