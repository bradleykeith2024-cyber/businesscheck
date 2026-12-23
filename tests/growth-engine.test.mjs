import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyGrowth,evaluateGrowth,approveGrowthAction,completeGrowthTask,validGrowthState,customerSignals,growthAiPrompt} from '../growth-engine.js';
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
