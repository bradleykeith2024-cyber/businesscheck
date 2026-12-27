import test from 'node:test';
import assert from 'node:assert/strict';
import {completedJobSignals,snapshotFromDocuments} from '../growth-snapshot.js';
import {emptyGrowth,evaluateGrowth,repeatedJobDriver,growthAiPrompt,approveGrowthAction,validGrowthState} from '../growth-engine.js';
import {businessBriefing} from '../business-briefing.js';
const day='2026-12-27';
const job=(id,actual={})=>({id,name:'PRIVATE_JOB_NAME',updatedAt:1,input:{sections:[],materials:[],crewSize:1,laborBasis:'fixed',productivity:1,hourlyLaborCost:25,price:100},actual:{revenue:160,labor:40,materials:0,other:0,hours:1,...actual}});
const estimates=(rows)=>({payload:{estimates:[],completedJobs:rows}});
test('repeated expense overruns surface even when overall job profit beats estimates',()=>{
 const input=estimates([job('private-id-a'),job('private-id-b')]);
 const jobs=completedJobSignals(input);
 assert.deepEqual(jobs,{count:2,lossJobs:0,hoursOverJobs:0,profitChange:9000,driver:{label:'Labor above estimate',count:2,amount:3000}});
 const before=structuredClone(input);
 const baseline=evaluateGrowth(snapshotFromDocuments(null,null,null,day),emptyGrowth(),day);
 const result=evaluateGrowth(snapshotFromDocuments(null,null,null,day,input),emptyGrowth(),day);
 const recommendation=result.actions.find(a=>a.action==='jobprofit');
 assert.match(recommendation.reason,/Labor above estimate on 2 of 2 saved jobs \(\$30\.00 in unfavorable differences before offsets\)/);
 assert.match(recommendation.reason,/loaded labor rates/);
 assert.equal(result.score,baseline.score);assert.equal(result.coverage,baseline.coverage);
 assert.deepEqual(result.dimensions,baseline.dimensions);
 assert.ok(validGrowthState(approveGrowthAction(emptyGrowth(),recommendation,new Date(day+'T12:00:00Z'),day)));
 const briefing=businessBriefing({estimates:input.payload},'admin',day).signals.find(s=>s.tool==='estimate');
 assert.match(briefing.evidence,/Labor above estimate on 2 of 2/);assert.match(briefing.action,/loaded labor rates/);
 assert.doesNotMatch(JSON.stringify([result,briefing]),/PRIVATE_JOB_NAME|private-id-/);
 assert.doesNotMatch(growthAiPrompt(result,emptyGrowth(),'operations'),/\$30\.00|loaded labor rates|PRIVATE_JOB_NAME/);
 assert.deepEqual(input,before);
});
test('single overruns do not establish a repeated pattern',()=>{
 const signals=completedJobSignals(estimates([job('a'),job('b',{labor:25})]));
 assert.equal(repeatedJobDriver(signals),null);
 assert.equal(evaluateGrowth({jobs:signals},emptyGrowth(),day).actions.some(a=>a.action==='jobprofit'),false);
});
test('driver ranking favors frequency before amount and uses only approved guidance',()=>{
 const signals=completedJobSignals(estimates([job('a',{materials:100}),job('b',{materials:100}),job('c')]));
 assert.equal(signals.driver.label,'Labor above estimate');
 assert.equal(signals.driver.count,3);
 assert.equal(signals.driver.amount,4500);
 assert.match(repeatedJobDriver(signals).action,/loaded labor rates/);
 for(const driver of [{label:'PRIVATE_PAYLOAD',count:2,amount:100},{label:'Labor above estimate',count:4,amount:100},{label:'Labor above estimate',count:1,amount:100},{label:'Labor above estimate',count:2,amount:0},{label:'Labor above estimate',count:2,amount:100,extra:'x'}]){
  const bad={...signals,driver};assert.equal(repeatedJobDriver(bad),null);assert.equal(evaluateGrowth({jobs:bad},emptyGrowth(),day).jobs,null);
 }
});
