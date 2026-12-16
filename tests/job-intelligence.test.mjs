import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateMeasurements,estimateJob,compareCrews,priceForMargin} from '../job-intelligence.js';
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
