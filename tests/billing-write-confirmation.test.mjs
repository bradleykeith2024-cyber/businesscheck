import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedBillingWrite} from '../server-preparation/billing-write-confirmation.js';

test('billing confirmation requires an explicitly successful exact returned row regardless of trigger count',()=>{
 const expected={event_id:'evt_fixture',payment_id:'pi_fixture'};
 const row={...expected};
 for(const changes of [1,2,3,8])assert.equal(confirmedBillingWrite({success:true,results:[row],meta:{changes}},expected),true);
 for(const result of [
  null,undefined,{meta:{changes:1}},{success:false,results:[row]},
  {success:true,results:[]},{success:true,results:null},{success:true,results:[row,row]},
  {success:true,results:[null]},{success:true,results:[{event_id:row.event_id}]},
  {success:true,results:[{...row,payment_id:'other'}]}
 ])assert.equal(confirmedBillingWrite(result,expected),false);
 assert.equal(confirmedBillingWrite({success:true,results:[row]},{}),false);
});
