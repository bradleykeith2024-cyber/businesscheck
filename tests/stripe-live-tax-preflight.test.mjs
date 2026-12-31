import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectLiveTaxCatalog} from '../server-preparation/stripe-live-tax-preflight.js';
const origin='https://businesscheckai.com';
const fakeKey='rk_'+'live_'+'x'.repeat(20);
function fixture(){
 const env={DB:{prepare:()=>({all:async()=>({success:true,results:[]})})},LIVE_TAX_PREFLIGHT_ENABLED:'true',LIVE_CHECKOUT_ENABLED:'false',PUBLIC_REGISTRATION_ENABLED:'false',STRIPE_LIVE_RESTRICTED_KEY:fakeKey,STRIPE_LIVE_ACCOUNT_ID:'acct_fixture',LIVE_TAX_REVIEWED_PRODUCT_CODE:'txcd_10103001',LIVE_SUBSCRIPTION_POLICY:JSON.stringify({currency:'USD',interval:'month',prices:{business:{amountMinor:1900,providerPriceId:'price_business'},business_plus:{amountMinor:4900,providerPriceId:'price_pro'}}})};
 const objects={
 'account':{object:'account',id:'acct_fixture',country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'},requirements:{disabled_reason:null,currently_due:[]}},
 'tax/settings':{object:'tax.settings',livemode:true,status:'active',head_office:{address:{country:'US',state:'KY'}}},
 'tax/registrations?status=active&limit=100':{object:'list',has_more:false,data:[{object:'tax.registration',livemode:true,status:'active',country:'US',country_options:{us:{state:'KY',type:'state_sales_tax'}}}]}
 };
 for(const [slug,amount] of [['business',1900],['pro',4900]]){
  objects['prices/price_'+slug]={object:'price',id:'price_'+slug,livemode:true,active:true,currency:'usd',unit_amount:amount,tax_behavior:'exclusive',type:'recurring',billing_scheme:'per_unit',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},product:'prod_'+slug};
  objects['products/prod_'+slug]={object:'product',id:'prod_'+slug,livemode:true,active:true,default_price:'price_'+slug,tax_code:env.LIVE_TAX_REVIEWED_PRODUCT_CODE};
 }
 const calls=[];
 const fetcher=async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,'https://api.stripe.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');assert.equal(opts.headers.Authorization,'Bearer '+fakeKey);
  const path=u.pathname.slice(4)+u.search;calls.push(path);
  assert.ok(objects[path],path);return Response.json(objects[path]);
 };
 const run=(patch={})=>inspectLiveTaxCatalog({env,request:new Request(origin),fetcher,...patch});
 return {run,env,objects,calls};
}
test('live tax catalog gate verifies both exclusive recurring prices and active registration using seven GETs only, not checkout readiness',async()=>{
 const f=fixture();assert.deepEqual(await f.run(),{catalogVerified:true,checkoutReady:false,reason:'live_tax_catalog_verified'});
 assert.equal(f.calls.length,7);
});
test('no provider access on wrong host, staging database, enabled live checkout/registration, missing flags or test credentials',async()=>{
 for(const mode of ['host','marker','checkout','registration','flag','test','price']){
  const f=fixture();let patch={};
  if(mode==='host')patch={request:new Request('https://businesscheck-staging.pages.dev')};
  if(mode==='marker')f.env.DB={prepare:()=>({all:async()=>({success:true,results:[{id:1}]})})};
  if(mode==='checkout')f.env.LIVE_CHECKOUT_ENABLED='true';
  if(mode==='registration')f.env.PUBLIC_REGISTRATION_ENABLED='true';
  if(mode==='flag')delete f.env.LIVE_TAX_PREFLIGHT_ENABLED;
  if(mode==='test')f.env.STRIPE_LIVE_RESTRICTED_KEY='rk_'+'test_'+'x'.repeat(20);
  if(mode==='price')f.env.LIVE_SUBSCRIPTION_POLICY=f.env.LIVE_SUBSCRIPTION_POLICY.replace('4900','5900');
  assert.equal((await f.run(patch)).catalogVerified,false,mode);assert.equal(f.calls.length,0,mode);
 }
});
test('wrong account, pending requirements, absent/extra/non-live collection registration, inclusive/old price and product mismatch fail closed',async()=>{
 for(const mode of ['account','requirements','tax','none','extra','test_registration','pagination','inclusive','old_price','product','default']){
  const f=fixture(),list=f.objects['tax/registrations?status=active&limit=100'];
  if(mode==='account')f.objects.account.id='acct_wrong';
  if(mode==='requirements')f.objects.account.requirements.currently_due=['verification'];
  if(mode==='tax')f.objects['tax/settings'].status='pending';
  if(mode==='none')list.data=[];
  if(mode==='extra')list.data.push({...list.data[0],country_options:{us:{state:'IN',type:'state_sales_tax'}}});
  if(mode==='test_registration')list.data[0].livemode=false;
  if(mode==='pagination')list.has_more=true;
  if(mode==='inclusive')f.objects['prices/price_business'].tax_behavior='inclusive';
  if(mode==='old_price')f.objects['prices/price_pro'].unit_amount=5900;
  if(mode==='product')f.objects['products/prod_pro'].tax_code='txcd_00000000';
  if(mode==='default')f.objects['products/prod_pro'].default_price='price_old';
  const result=await f.run();assert.equal(result.catalogVerified,false,mode);assert.equal(result.checkoutReady,false,mode);
  assert.equal(Object.keys(result).length,3);
 }
});
