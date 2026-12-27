import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesSavedJobName,quoteDraftFromEstimate,validEstimateQuoteDraft,completedJobsCSV,summarizeCompletedJobs,compareCompletedJob,estimateMeasurements,estimateJob,compareCrews,priceForMargin} from '../job-intelligence.js';
import {validEstimatePayload} from '../server-preparation/estimate-validation.js';
const base={sections:[{length:20,width:30}],crewSize:2,productivity:100,hourlyLaborCost:25,setupHours:0.5,price:500,otherCosts:20};
test('rectangular sections return combined area and sum of individual perimeters',()=>{
 const result=estimateMeasurements([{length:20,width:30},{length:10,width:5}]);
 assert.equal(result.area,650);assert.equal(result.perimeter,130);
});
test('crew duration includes setup and efficiency while costs use total worker hours',()=>{
 const result=estimateJob({...base,efficiencyPercent:75});
 assert.equal(result.productiveWorkerHours,6);
 assert.equal(result.elapsedHours,4.5);assert.equal(result.paidWorkerHours,9);assert.equal(result.laborCents,22500);
});
test('material waste and package rounding are included in profit estimate',()=>{
 const result=estimateJob({...base,materials:[{name:'Paint',unit:'gallon',basis:'area',quantityPerUnit:0.01,wastePercent:10,packageSize:1,packageCost:30}]});
 assert.equal(result.materials[0].packages,7);assert.equal(result.materialCents,21000);
 assert.equal(result.laborCents,17500);assert.equal(result.totalCostCents,40500);assert.equal(result.profitCents,9500);assert.equal(result.marginPercent,19);
});
test('fixed jobs work without measurements and zero revenue has no margin',()=>{
 const result=estimateJob({...base,sections:[],laborBasis:'fixed',productivity:0.5,crewSize:1,setupHours:0,price:0});
 assert.equal(result.elapsedHours,2);assert.equal(result.marginPercent,null);assert.equal(result.profitCents,-7000);
});
test('exact package boundaries do not overorder from floating point noise',()=>{
 const result=estimateJob({...base,materials:[{name:'Supply',unit:'unit',basis:'fixed',quantityPerUnit:0.1+0.2,packageSize:0.1,packageCost:5}]});
 assert.equal(result.materials[0].packages,3);
});
test('invalid or unsupported values fail closed',()=>{
 for(const invalid of [{crewSize:0},{crewSize:1.5},{productivity:0},{efficiencyPercent:101},{price:-1},{sections:[{length:-1,width:3}]},{hourlyLaborCost:Infinity},{laborBasis:'unknown'}])assert.throws(()=>estimateJob({...base,...invalid}));
 assert.throws(()=>estimateJob({...base,materials:[{name:'Supply',unit:'unit',basis:'area',quantityPerUnit:1,packageSize:0,packageCost:5}]}));
});

test('crew comparison chooses least-cost crew that meets deadline',()=>{
 const result=compareCrews(base,4,3);
 assert.equal(result.scenarios.length,4);
 assert.equal(result.scenarios[0].elapsedHours,6.5);
 assert.equal(result.scenarios[1].meetsTarget,false);
 assert.equal(result.lowestCost.crewSize,3);
 assert.equal(result.lowestCost.elapsedHours,2.5);
 assert.equal(compareCrews(base,4,0.5).lowestCost,null);
 assert.equal(compareCrews(base,4).lowestCost.crewSize,1);
 assert.throws(()=>compareCrews(base,101));
});
test('target pricing rounds up to meet desired margin, not markup',()=>{
 assert.equal(priceForMargin(40500,25).priceCents,54000);
 assert.equal(priceForMargin(100,30).priceCents,143);
 assert.ok(priceForMargin(100,30).marginPercent>=30);
 assert.equal(priceForMargin(0,25).marginPercent,null);
 assert.equal(priceForMargin(1234,0).priceCents,1234);
 assert.throws(()=>priceForMargin(100,100));
 assert.throws(()=>priceForMargin(100,25.001));
});

const actual={revenue:480,labor:225,materials:10,other:25,hours:9};
test('completed job compares paid crew hours and costs without changing the estimate',()=>{
 const original=structuredClone(base);
 const r=compareCompletedJob(base,actual);
 assert.equal(r.costCents,26000);
 assert.equal(r.profitCents,22000);
 assert.equal(r.profitChangeCents,-8500);
 assert.equal(r.hoursChange,2);
 assert.equal(r.profitPerHourCents,2444);
 assert.deepEqual(r.largestGap,{label:'Extra labor cost',cents:5000});
 assert.deepEqual(base,original);
});
test('zero denominators are unavailable and losses remain visible',()=>{
 const r=compareCompletedJob(base,{...actual,revenue:0,hours:0});
 assert.equal(r.profitCents,-26000);
 assert.equal(r.marginPercent,null);
 assert.equal(r.profitPerHourCents,null);
 assert.equal(r.largestGap.label,'Revenue shortfall');
});
test('better results do not invent unfavorable costs',()=>{
 const r=compareCompletedJob(base,{revenue:510.01,labor:175,materials:0,other:20,hours:7});
 assert.equal(r.profitChangeCents,1001);
 assert.equal(r.hoursChange,0);
 assert.equal(r.largestGap,null);
});
test('missing or invalid actuals never default to zero',()=>{
 for(const key of Object.keys(actual)){
  for(const bad of [undefined,null,'',NaN,Infinity,-1,0.0001])
   assert.throws(()=>compareCompletedJob(base,{...actual,[key]:bad}));
 }
});

test('completed snapshots validate and remain independent of saved estimates',()=>{
 const report={id:'r1',name:'Fictional completed job',updatedAt:1,input:{...base,materials:[]},actual};
 assert.equal(validEstimatePayload({estimates:[]}),true);
 assert.equal(validEstimatePayload({estimates:[],completedJobs:[report]}),true);
 for(const bad of [
  {...report,id:'bad/id'}, {...report,updatedAt:-1}, {...report,actual:{...actual,hours:-1}},
  {...report,actual:{...actual,labor:0.123}}, {...report,actual:{...actual,extra:1}},
  {...report,profitCents:90000}, {...report,input:{...report.input,crewSize:0}}
 ]) assert.equal(validEstimatePayload({estimates:[],completedJobs:[bad]}),false);
 assert.equal(validEstimatePayload({estimates:[],completedJobs:[report,report]}),false);
 assert.equal(validEstimatePayload({estimates:[],completedJobs:Array.from({length:51},(_,i)=>({...report,id:'r'+i}))}),false);
 assert.equal(validEstimatePayload({estimates:[],completedJobs:null}),false);
});

const completed=(id,updatedAt,actual)=>({id,updatedAt,input:{...base,materials:[]},actual});
test('history weights margins by revenue and finds repeated overruns without inventing missing evidence',()=>{
 const reports=[completed('r1',1,actual),completed('r2',2,{revenue:100,labor:200,materials:0,other:0,hours:8})];
 const before=structuredClone(reports),r=summarizeCompletedJobs(reports);
 assert.equal(r.revenue,58000);
 assert.equal(r.costs,46000);
 assert.equal(r.profit,12000);
 assert.equal(r.plannedProfit,61000);
 assert.equal(r.profitChange,-49000);
 assert.ok(Math.abs(r.margin-12000/58000*100)<1e-8);
 assert.equal(r.hours,17);assert.equal(r.plannedHours,14);assert.equal(r.hoursOverJobs,2);
 assert.equal(r.lossJobs,1);
 assert.equal(r.profitPerHour,706);
 assert.deepEqual(r.drivers.map(d=>[d.label,d.count,d.amount]),[['Revenue below estimate',2,42000],['Labor above estimate',2,7500]]);
 assert.equal(r.latest,null);
 assert.deepEqual(reports,before);
});
test('history compares latest three saves with the preceding three, independent of list order',()=>{
 const rows=Array.from({length:6},(_,i)=>completed('r'+i,i,i>=3?{...actual,revenue:520,hours:7}:actual));
 const r=summarizeCompletedJobs(rows.reverse());
 assert.equal(r.latest.revenue,156000);assert.equal(r.previous.revenue,144000);
 assert.equal(r.latest.hours,21);assert.equal(r.previous.hours,27);
 assert.ok(r.latest.margin>r.previous.margin);
});
test('empty history, zero revenue or hours, duplicate IDs and invalid totals are handled',()=>{
 const empty=summarizeCompletedJobs([]);assert.equal(empty.count,0);assert.equal(empty.margin,null);assert.equal(empty.profitPerHour,null);
 const row=completed('r1',1,{...actual,revenue:0,hours:0});
 assert.equal(summarizeCompletedJobs([row]).margin,null);
 assert.equal(summarizeCompletedJobs([row,completed('r2',2,actual)]).profitPerHour,null);
 assert.throws(()=>summarizeCompletedJobs([row,row]));
 assert.throws(()=>summarizeCompletedJobs([completed('r1',1,{...actual,labor:-1})]));
});


test('completed jobs CSV exports saved comparisons in descending save order without mutation',()=>{
 const rows=[{...completed('a',1,actual),name:'Fictional "Job", A'},{...completed('b',2,{...actual,revenue:0,hours:0}),name:' =SUM(1,2)'}];
 const before=structuredClone(rows),csv=completedJobsCSV(rows),lines=csv.split('\r\n');
 assert.match(lines[0],/Estimated profit \(USD\)/);
 assert.ok(lines[1].startsWith('"\'=SUM(1,2)","1970-01-01T00:00:00.002Z"'));
 assert.ok(lines[1].includes('"-260"'));
 assert.ok(lines[1].endsWith(',"",""'));
 assert.ok(lines[2].startsWith('"Fictional ""Job"", A","1970-01-01T00:00:00.001Z"'));
 assert.match(lines[2],/"500","480","195","260","305","220","-85","7","9"/);
 assert.deepEqual(rows,before);
});
test('job CSV guards formula prefixes and rejects invalid saved snapshots',()=>{
 for(const name of ['+1','-1','@SUM(1)','\t=1','\uFEFF=1']){
  const row={...completed('a',1,actual),name};
  assert.ok(completedJobsCSV([row]).split('\r\n')[1].startsWith('"\''+name.trim()+'"'));
 }
 assert.throws(()=>completedJobsCSV([{...completed('a',1,actual),name:''}]));
 assert.throws(()=>completedJobsCSV([{...completed('a',Number.MAX_SAFE_INTEGER,actual),name:'Invalid date'}]));
 assert.equal(completedJobsCSV([]).split('\r\n').length,2);
});


test('scope per paid hour compares separate measurement bases using the same eligible saved jobs',()=>{
 const rows=[
  completed('a',1,{...actual,hours:9}),
  {...completed('b',2,{...actual,hours:3}),input:{...base,sections:[{length:10,width:20}],crewSize:1,setupHours:0,materials:[]}},
  {...completed('c',3,{...actual,hours:2}),input:{...base,laborBasis:'perimeter',crewSize:1,setupHours:0,materials:[]}},
  {...completed('d',4,{...actual,hours:0}),input:{...base,laborBasis:'perimeter',materials:[]}},
  {...completed('e',5,{...actual,hours:4}),input:{...base,laborBasis:'fixed',sections:[],productivity:0.5,crewSize:1,setupHours:0,materials:[]}}
 ];
 const before=structuredClone(rows),r=summarizeCompletedJobs(rows),[area,perimeter,fixed]=r.productivity;
 assert.deepEqual(area,{basis:'area',count:2,excluded:0,scope:800,plannedHours:9,actualHours:12,plannedRate:800/9,actualRate:800/12});
 assert.deepEqual(perimeter,{basis:'perimeter',count:1,excluded:1,scope:100,plannedHours:1,actualHours:2,plannedRate:100,actualRate:50});
 assert.deepEqual(fixed,{basis:'fixed',count:1,excluded:0,scope:1,plannedHours:2,actualHours:4,plannedRate:0.5,actualRate:0.25});
 assert.deepEqual(rows,before);
});
test('zero scope or zero actual paid hours cannot manufacture an observed rate',()=>{
 const rows=[{...completed('a',1,actual),input:{...base,sections:[],materials:[]}},completed('b',2,{...actual,hours:0})];
 assert.deepEqual(summarizeCompletedJobs(rows).productivity,[{basis:'area',count:0,excluded:2,scope:0,plannedHours:0,actualHours:0,plannedRate:null,actualRate:null}]);
 assert.deepEqual(summarizeCompletedJobs([]).productivity,[]);
});


test('estimate-to-quote preparation transfers only a positive, supported proposed price',()=>{
 const input={...base,price:250.25,privateNotes:'PRIVATE',materials:[{name:'PRIVATE_COST',unit:'bag',basis:'fixed',quantityPerUnit:1,packageCost:5}]};
 const before=structuredClone(input);
 assert.deepEqual(quoteDraftFromEstimate(input),{priceCents:25025});
 assert.deepEqual(input,before);
 assert.deepEqual(quoteDraftFromEstimate({...base,price:1000000}),{priceCents:100000000});
 for(const patch of [{price:0},{price:1000000.01},{crewSize:0},{sections:[],laborBasis:'area'},{price:NaN}])assert.equal(quoteDraftFromEstimate({...base,...patch}),null);
 for(const bad of [null,{},[],{priceCents:0},{priceCents:1.5},{priceCents:100000001},{priceCents:100,customer:'PRIVATE'},{priceCents:'100'}])assert.equal(validEstimateQuoteDraft(bad),false);
 assert.equal(validEstimateQuoteDraft({priceCents:1}),true);
});


test('saved job name search is case-insensitive and requires every query term',()=>{
 const row={name:'Fictional lawn maintenance',privateNotes:'secret data'};
 assert.equal(matchesSavedJobName(row,'   MAINTENANCE lawn  '),true);
 assert.equal(matchesSavedJobName(row,''),true);
 assert.equal(matchesSavedJobName(row,'lawn cleaning'),false);
 assert.equal(matchesSavedJobName(row,'secret'),false);
 assert.equal(matchesSavedJobName(null,'lawn'),false);
 assert.equal(matchesSavedJobName(row,null),false);
});
