import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyGrowth,evaluateGrowth,approveGrowthAction,completeGrowthTask,validGrowthState,customerSignals,growthAiPrompt,deferGrowthAction,restoreGrowthAction,recordGrowthReview,growthAdvisorRequest,localAdvisorPlan} from '../growth-engine.js';
import {emptyWebsite,normalizeWebsite,buildWebsiteHtml,validWebsiteDraft} from '../website-builder-core.js';
import {readDocument,updateDocument,ownerOnlyDocument} from '../server-preparation/workspace-access.js';
const today='2026-12-22',now=new Date('2026-12-22T12:00:00Z');
test('health score discloses insufficient data, coverage, and current partial reporting period',()=>{
 const state=emptyGrowth(),blank=evaluateGrowth({},state,today);
 assert.equal(blank.score,null);assert.equal(blank.coverage,15);assert.ok(blank.actions.some(a=>a.action==='finances'));
 const report=evaluateGrowth({period:'2026-12',revenue:100000,expenses:50000,priorPeriod:'2026-11',priorRevenue:90000,customerCount:4,tracked:4,due:1},state,today);
 assert.equal(report.coverage,80);assert.equal(report.dimensions.find(x=>x.key==='trend').score,null);assert.equal(report.score,73);
 const complete=evaluateGrowth({period:'2026-11',revenue:80000,expenses:90000,priorPeriod:'2026-10',priorRevenue:100000,customerCount:2,tracked:2,due:2},state,today);
 assert.equal(complete.coverage,100);assert.ok(complete.score<20);assert.ok(complete.actions.some(a=>a.action==='cash'));assert.ok(complete.actions.some(a=>a.action==='trend'));
});
test('follow-up signals use saved dates, not made-up totals',()=>{
 assert.deepEqual(customerSignals([{followUp:today},{follow:'2027-01-01'},{follow:'bad'},{}],today),{customerCount:4,tracked:2,due:1});
});
test('approval writes a single explicit internal task; no auto-execution or duplicates',()=>{
 const state=emptyGrowth(),result=evaluateGrowth({},state,today),a=result.actions[0],approved=approveGrowthAction(state,a,now,today);
 assert.equal(state.tasks.length,0);assert.equal(approved.tasks.length,1);assert.equal(approved.tasks[0].dueDate,'2026-12-29');assert.equal(approved.tasks[0].completedAt,null);assert.ok(validGrowthState(approved));
 assert.throws(()=>approveGrowthAction(approved,a,now,today));assert.ok(!evaluateGrowth({},approved,today).actions.some(x=>x.action===a.action));
 const completed=completeGrowthTask(approved,approved.tasks[0].id,true,now);assert.equal(completed.tasks[0].completedAt,now.toISOString());assert.match(growthAiPrompt(result,state),/Do not invent competitors/);
 assert.equal(validGrowthState({...state,autopilot:'true'}),false);
 assert.equal(validGrowthState({...state,goal:{revenueCents:-1,date:today}}),false);
});
test('website builder emits static responsive escaped HTML with explicit contact links',()=>{
 const draft={...emptyWebsite(),name:'<script>alert(1)</script>',headline:'Professional service',description:'We provide repairs & cleanup.',services:['Repair <img onerror=alert(1)>'],phone:'202-555-0100',email:'hello@example.com'};
 assert.equal(validWebsiteDraft(draft),true);assert.equal(normalizeWebsite(draft).phone,'+12025550100');const html=buildWebsiteHtml(draft);
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.doesNotMatch(html,/<script|<img|<iframe|fetch\(/);assert.match(html,/href="tel:\+12025550100"/);assert.match(html,/href="sms:\+12025550100"/);assert.match(html,/href="mailto:hello@example.com"/);assert.doesNotMatch(buildWebsiteHtml(draft,{preview:true}),/href="(?:tel:|sms:|mailto:)/);
 assert.throws(()=>buildWebsiteHtml(emptyWebsite()));assert.equal(validWebsiteDraft({...draft,email:'x@example.com?subject=oops'}),false);
});
test('growth and website documents use owner-only membership conditions',async()=>{
 const sqls=[];const db={prepare(sql){sqls.push(sql);return {bind(){return {first:async()=>null,run:async()=>({meta:{changes:1}})};}};}};
 for(const key of ['growth','website']){assert.equal(ownerOnlyDocument(key),true);await readDocument(db,'a','w',key);await updateDocument(db,'a','w',key,{},1);}
 assert.ok(sqls.every(sql=>sql.includes("role='owner'")&&!sql.includes("'admin'")));
 sqls.length=0;await readDocument(db,'a','w','customers');assert.match(sqls[0],/role IN \('owner','admin'\)/);
});

test('postponed actions stay out of approvals for seven days and can be restored',()=>{
 const legacy={version:1,autopilot:false,goal:null,competitors:[],tasks:[]};
 assert.ok(validGrowthState(legacy));
 const a=evaluateGrowth({},legacy,today).actions[0],postponed=deferGrowthAction(legacy,a.action,now,today);
 assert.ok(validGrowthState(postponed));assert.equal(postponed.deferred[0].until,'2026-12-29');assert.equal(postponed.tasks.length,0);
 assert.ok(!evaluateGrowth({},postponed,today).actions.some(x=>x.action===a.action));assert.throws(()=>approveGrowthAction(postponed,a,now,today));
 assert.ok(evaluateGrowth({},postponed,'2026-12-29').actions.some(x=>x.action===a.action));
 assert.ok(evaluateGrowth({},restoreGrowthAction(postponed,a.action),today).actions.some(x=>x.action===a.action));assert.equal(validGrowthState({...legacy,deferred:[{action:'send-email',deferredAt:now.toISOString(),until:today}]}),false);
});
test('review history is one snapshot per day and never retains more than thirty',()=>{
 let state=emptyGrowth();for(let i=0;i<34;i++){const d=new Date(Date.UTC(2026,0,1+i,12)),day=d.toISOString().slice(0,10);state=recordGrowthReview(state,evaluateGrowth({},state,day),d,day);}
 assert.equal(state.reviews.length,30);assert.ok(validGrowthState(state));
 const last=state.reviews.at(-1);state=recordGrowthReview(state,evaluateGrowth({},state,last.day),new Date(last.day+'T14:00:00Z'),last.day);assert.equal(state.reviews.length,30);assert.equal(state.reviews.at(-1).reviewedAt,last.day+'T14:00:00.000Z');
 assert.ok(growthAiPrompt(evaluateGrowth({},state,today),state,'customers').includes('customer follow-up and retention'));assert.throws(()=>growthAiPrompt(evaluateGrowth({},state,today),state,'unknown'));
});
test('website layout selection is allowlisted and existing drafts remain valid',()=>{
 const base={...emptyWebsite(),name:'Fictional service',headline:'Service in your town',description:'A fictional example',services:['Cleaning'],email:'hello@example.com'};
 const legacy={...base};delete legacy.layout;assert.equal(normalizeWebsite(legacy).layout,'classic');
 for(const layout of ['classic','services','local']){assert.ok(validWebsiteDraft({...base,layout}));assert.ok(buildWebsiteHtml({...base,layout}).includes('<body class="layout-'+layout+'">'));}
 assert.equal(validWebsiteDraft({...base,layout:'<script>'}),false);
});
test('local Advisor decisions use fixed action catalog, not personal record text',()=>{
 const state={...emptyGrowth(),competitors:[{id:'c1',name:'PRIVATE_COMPETITOR',source:'https://example.test',service:'PRIVATE_SERVICE',price:'PRIVATE_PRICE',strength:'PRIVATE_NOTE',opportunity:'PRIVATE_OPPORTUNITY',date:today}]};
 const result=evaluateGrowth({...customerSignals([{name:'PRIVATE_CUSTOMER',email:'private@example.test',followUp:today}],today)},state,today);
 const draft=growthAiPrompt(result,state,'customers');
 assert.doesNotMatch(draft,/PRIVATE_|private@example/);
 assert.equal(localAdvisorPlan(result,'customers')[0].title,'Review customer follow-ups');
 assert.deepEqual(growthAdvisorRequest('fictional',draft),{workspace:'fictional',message:draft,history:[],useBusinessProfile:false,webSearch:false});
 assert.throws(()=>growthAdvisorRequest('fictional',''));
 assert.equal(validGrowthState({...state,scheduledReview:'true'}),false);
});

test('repeat-service opportunities use dated active records only without changing score weights',async()=>{
 const {retentionSignals}=await import('../growth-engine.js');
 const records=[
  {status:'active',lastService:'2026-09-23',name:'PRIVATE_NAME'},
  {status:'active',lastService:'2026-08-01',nextService:'2026-12-23'},
  {status:'active',lastService:'2026-12-21'},
  {status:'active',lastService:'2027-01-01'},
  {status:'former',lastService:'2026-01-01'},
  {status:'active',lastService:'invalid'},
  {status:'active',lastService:'2026-01-01',nextService:'bad'}
 ];
 const retention=retentionSignals(records,today);
 assert.deepEqual(retention,{active:6,dated:4,candidates:1});
 const snapshot={period:'2026-11',revenue:100000,expenses:30000,priorPeriod:'2026-10',priorRevenue:90000,customerCount:7,tracked:2,due:1};
 const before=evaluateGrowth(snapshot,emptyGrowth(),today),after=evaluateGrowth({...snapshot,retention},emptyGrowth(),today);
 assert.equal(before.score,after.score);assert.equal(before.coverage,after.coverage);assert.deepEqual(before.dimensions,after.dimensions);
 const candidate=after.actions.find(a=>a.action==='retention');assert.ok(candidate);assert.match(candidate.reason,/does not establish churn/);
 assert.doesNotMatch(growthAiPrompt(after,emptyGrowth(),'customers'),/PRIVATE_NAME/);
 assert.ok(validGrowthState(approveGrowthAction(emptyGrowth(),candidate,now,today)));
 assert.equal(evaluateGrowth({...snapshot,retention:{active:1,dated:1,candidates:2}},emptyGrowth(),today).actions.some(a=>a.action==='retention'),false);
 assert.equal(retentionSignals(null,today),null);
});

test('completed-job signals stay separate from weighted financial scores and drive local opportunities',async()=>{
 const {snapshotFromDocuments}=await import('../growth-snapshot.js');
 const input={sections:[],materials:[],crewSize:1,laborBasis:'fixed',productivity:1,hourlyLaborCost:25,price:100};
 const report={id:'r1',name:'PRIVATE_JOB_NAME',updatedAt:1,input,actual:{revenue:50,labor:60,materials:5,other:0,hours:2}};
 const estimates={payload:{estimates:[],completedJobs:[report]}};
 const baseline=snapshotFromDocuments(null,null,null,today);
 const snapshot=snapshotFromDocuments(null,null,null,today,estimates);
 assert.deepEqual(snapshot.jobs,{count:1,lossJobs:1,hoursOverJobs:1,profitChange:-9000});
 assert.equal(snapshot.revenue,null);
 const a=evaluateGrowth(baseline,emptyGrowth(),today),b=evaluateGrowth(snapshot,emptyGrowth(),today);
 assert.equal(a.score,b.score);assert.equal(a.coverage,b.coverage);assert.deepEqual(a.dimensions,b.dimensions);
 const recommendation=b.actions.find(x=>x.action==='jobprofit');assert.ok(recommendation);
 assert.match(recommendation.reason,/1 of 1/);
 assert.equal(localAdvisorPlan(b,'operations')[0].title,'Review completed-job profitability');
 assert.ok(validGrowthState(approveGrowthAction(emptyGrowth(),recommendation,now,today)));
 const draft=growthAiPrompt(b,emptyGrowth(),'operations');
 assert.match(draft,/Saved completed-job evidence: 1 snapshots/);
 assert.match(draft,/do not establish overall business profit/);
 assert.doesNotMatch(draft,/PRIVATE_JOB_NAME|r1/);
 assert.ok(!evaluateGrowth(snapshot,approveGrowthAction(emptyGrowth(),recommendation,now,today),today).actions.some(x=>x.action==='jobprofit'));
 assert.equal(snapshotFromDocuments(null,null,null,today,{payload:{estimates:[],completedJobs:[{...report,actual:{...report.actual,labor:-1}}]}}).jobs,null);
 assert.equal(snapshotFromDocuments(null,null,null,today,{payload:{estimates:[],completedJobs:[]}}).jobs,null);
 assert.equal(evaluateGrowth({...baseline,jobs:{count:1,lossJobs:2,hoursOverJobs:0,profitChange:-1}},emptyGrowth(),today).jobs,null);
});

test('missing cloud financial or customer evidence is not a zero amount or a valid health score',async()=>{
 const {snapshotFromDocuments}=await import('../growth-snapshot.js');
 const customers={payload:{records:[{id:'c',followUp:today}]}};
 const q={id:'q',customer:'Fictional',status:'accepted',createdAt:'2026-11-01T00:00:00Z',items:[{description:'Example',quantity:1,price:10000}],subtotal:10000,taxCents:0,total:10000};
 const financial={payload:{quotes:[q],invoices:[{...q,id:'i',quoteId:'q',status:'issued',paidCents:10000,payments:[{amountCents:10000,recordedAt:q.createdAt}]}]}};
 const costs={payload:{expenses:[{id:'e',date:'2026-11-02',amountCents:5000,category:'Other',description:'Example',createdAt:'2026-11-02T00:00:00Z'}]}};
 for(const [f,c] of [[financial,null],[null,costs],[financial,{payload:{}}],[{payload:{quotes:[q]}},costs],[{payload:null},costs]]){
  const snapshot=snapshotFromDocuments(customers,f,c,today);
  assert.equal(snapshot.revenue,null);assert.equal(snapshot.expenses,null);
  assert.equal(evaluateGrowth(snapshot,emptyGrowth(),today).score,null);
 }
 const known=snapshotFromDocuments(customers,financial,costs,today);
 assert.equal(known.revenue,10000);assert.equal(known.expenses,5000);
 assert.notEqual(evaluateGrowth(known,emptyGrowth(),today).score,null);
 assert.equal(snapshotFromDocuments(null,financial,costs,today).customerCount,null);
});
test('campaign opportunity uses only validated aggregates and leaves weighted health unchanged',async()=>{
 const {campaignSignals}=await import('../growth-engine.js');
 const {snapshotFromDocuments}=await import('../growth-snapshot.js');
 const payload={records:[
  {id:'one',name:'PRIVATE_CAMPAIGN',sent:10,replies:1,converted:0,revenueCents:0,costCents:1000},
  {id:'two',sent:5,replies:1,converted:1,revenueCents:2000},
  {id:'three',sent:4,replies:2,converted:1,revenueCents:5000,costCents:1000}
 ]};
 const c=campaignSignals(payload);
 assert.deepEqual(c,{count:3,sent:19,replies:4,converted:2,knownSpend:2000,knownRevenue:5000,missingSpend:1,noConversion:1,belowSpend:1});
 const snapshot=snapshotFromDocuments(null,null,null,today,null,{payload});
 const base=evaluateGrowth(snapshotFromDocuments(null,null,null,today),emptyGrowth(),today),review=evaluateGrowth(snapshot,emptyGrowth(),today);
 assert.equal(review.score,base.score);assert.equal(review.coverage,base.coverage);
 assert.deepEqual(review.dimensions,base.dimensions);
 const opportunity=review.actions.find(a=>a.action==='campaignreview');assert.ok(opportunity);
 assert.match(opportunity.reason,/not net profit/);
 assert.equal(localAdvisorPlan(review,'marketing')[0].title,'Review campaign performance');
 assert.ok(validGrowthState(approveGrowthAction(emptyGrowth(),opportunity,now,today)));
 assert.doesNotMatch(growthAiPrompt(review,emptyGrowth(),'marketing'),/PRIVATE_CAMPAIGN/);
 assert.equal(campaignSignals({records:[{...payload.records[0],costCents:-1}]}),null);
 assert.equal(campaignSignals({records:[payload.records[0],payload.records[0]]}),null);
 assert.equal(campaignSignals({records:[{...payload.records[0],converted:11}]}),null);
 assert.equal(campaignSignals({records:[{...payload.records[0],sent:Number.MAX_SAFE_INTEGER},{...payload.records[2]}]}),null);
 assert.equal(evaluateGrowth({campaigns:{...c,belowSpend:4}},emptyGrowth(),today).campaigns,null);
});
