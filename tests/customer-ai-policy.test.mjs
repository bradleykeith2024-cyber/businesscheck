import test from 'node:test';
import assert from 'node:assert/strict';
import {configuredCustomerAIPolicy} from '../server-preparation/customer-ai-policy.js';
const good={aiCostMicros:10,searchCostMicros:20,platformCeiling:1000,requestsPerMinute:10,plans:{free:{ai:0,search:0,costMicros:0},professional:{ai:50,search:10,costMicros:1000}}};
test('valid zero allowances and approved paid plan are preserved without defaults',()=>{
 assert.deepEqual(configuredCustomerAIPolicy(JSON.stringify(good)),good);
});
test('invalid configured values never authorize a partial policy',()=>{
 for(const raw of [undefined,null,42,good,'','null','[]','{',JSON.stringify({...good,plans:null}),JSON.stringify({...good,plans:{professional:good.plans.professional}}),JSON.stringify({...good,plans:{...good.plans,professional:[]}}),JSON.stringify({...good,plans:{...good.plans,professional:{ai:1.5,search:1,costMicros:100}}}),JSON.stringify({...good,searchCostMicros:0}),JSON.stringify({...good,platformCeiling:-1}),JSON.stringify({...good,aiCostMicros:Number.MAX_SAFE_INTEGER}),JSON.stringify({...good,requestsPerMinute:'10'})]){
  assert.equal(configuredCustomerAIPolicy(raw),null);
 }
});
