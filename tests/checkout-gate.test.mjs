import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutPrice,authorizeCheckout} from '../server-preparation/checkout-gate.js';
const now=1800000000;
const policy={enabled:true,currency:'USD',interval:'month',prices:{professional:{amountMinor:1500,providerPriceId:'test_price'},business:{amountMinor:1900,providerPriceId:'price_business'}}};
function setup({role='owner',restrictions=[],billing=null,success=true}={}){
 const db={prepare(sql){return {bind(...args){return {async first(){
  if(sql.includes('memberships')){assert.deepEqual(args,['account','workspace']);return {role};}
  if(sql.includes('billing_accounts')){assert.deepEqual(args,['workspace']);return billing;}
  throw Error('Unexpected query');
 },async all(){assert.match(sql,/account_restrictions/);assert.deepEqual(args,['account']);return {success,results:restrictions};}};}};}};
 return {db,run:extra=>authorizeCheckout(db,{account:'account',workspace:'workspace',plan:'business',policy,now,...extra})};
}
test('only explicitly enabled server-approved recurring USD prices are selected',()=>{
 assert.deepEqual(checkoutPrice(policy,'professional'),{plan:'professional',amountMinor:1500,providerPriceId:'test_price',currency:'USD',interval:'month'});
 for(const key of ['free','enterprise','constructor','__proto__','unknown'])assert.equal(checkoutPrice(policy,key),null);
 for(const patch of [{enabled:false},{currency:'EUR'},{interval:'year'},{prices:{professional:{amountMinor:0,providerPriceId:'test_price'}}},{prices:{professional:{amountMinor:1500,providerPriceId:'https://evil.test'}}}])assert.equal(checkoutPrice({...policy,...patch},'professional'),null);
});
test('legacy Professional price remains readable but cannot reserve a new purchase',async()=>{
 const db={prepare(){assert.fail('retired plan must not query or write');}};
 assert.equal(checkoutPrice(policy,'professional').amountMinor,1500);
 assert.equal((await authorizeCheckout(db,{account:'account',workspace:'workspace',plan:'professional',policy,now})).reason,'checkout_unavailable');
 assert.equal((await setup().run()).price.plan,'business');
 const proPolicy={...policy,prices:{...policy.prices,business_plus:{amountMinor:4900,providerPriceId:'price_business_plus'}}};
 assert.equal((await setup().run({plan:'business_plus',policy:proPolicy})).price.amountMinor,4900);
});
test('checkout is limited to workspace owners',async()=>{
 for(const role of ['admin','member',null])assert.equal((await setup({role}).run()).reason,'owner_required');
 assert.equal((await setup().run()).allowed,true);
});
test('disabled checkout never queries billing or membership',async()=>{
 const db={prepare(){assert.fail('unexpected DB query');}};
 assert.equal((await authorizeCheckout(db,{account:'account',workspace:'workspace',plan:'business',policy:{...policy,enabled:false},now})).reason,'checkout_unavailable');
});
test('refund cooldown and permanent restrictions block paid access',async()=>{
 for(const kind of ['paid_cooldown','permanent'])assert.equal((await setup({restrictions:[{kind,starts_at:now-10,ends_at:now+10,revoked_at:null}]}).run()).reason,'paid_access_restricted');
 assert.equal((await setup({restrictions:[{kind:'paid_cooldown',starts_at:now-20,ends_at:now-1,revoked_at:null}]}).run()).allowed,true);
 await assert.rejects(setup({success:false}).run());
});
test('existing subscriptions require reconciliation rather than a second checkout',async()=>{
 for(const billing of [{provider_subscription_id:'sub_1',plan_key:'free',status:'free'},{plan_key:'professional',status:'active'},{plan_key:'free',status:'past_due'}])assert.equal((await setup({billing}).run()).reason,'billing_review_required');
 const result=await setup({billing:{provider_customer_id:'cus_1',provider_subscription_id:null,plan_key:'free',status:'free'}}).run();
 assert.equal(result.providerCustomerId,'cus_1');
 assert.equal(result.allowed,true);
});

test('superseded Business and Pro prices remain readable for history but cannot reserve a new checkout',async()=>{
 const db={prepare(){assert.fail('stale price must not query or write');}};
 const old={...policy,prices:{business:{amountMinor:2900,providerPriceId:'price_old_b'},business_plus:{amountMinor:5900,providerPriceId:'price_old_pro'}}};
 for(const [plan,amount] of [['business',2900],['business_plus',5900]]){
  assert.equal(checkoutPrice(old,plan).amountMinor,amount);
  assert.equal((await authorizeCheckout(db,{account:'account',workspace:'workspace',plan,policy:old,now})).reason,'checkout_unavailable');
 }
});
