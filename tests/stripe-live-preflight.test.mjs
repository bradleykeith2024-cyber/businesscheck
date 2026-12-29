import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedLivePricePolicy,inspectLiveSubscriptionReadiness} from '../server-preparation/stripe-live-preflight.js';
const origin='https://businesscheckai.com',request=new Request(origin+'/account');
function fixture(){
 const prices={business:{amountMinor:1900,providerPriceId:'price_business_fixture'},business_plus:{amountMinor:4900,providerPriceId:'price_plus_fixture'}};
 const policy={currency:'USD',interval:'month',prices};
 const account={object:'account',id:'acct_fixture',charges_enabled:true,payouts_enabled:true,details_submitted:true,capabilities:{card_payments:'active'}};
 const env={PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',OIDC_ISSUER:'https://accounts.google.com',OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:'https://accounts.google.com/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture',OIDC_CLIENT_SECRET:'fixture',REGISTRATION_RATE_SECRET:'fictional-value-at-least-thirty-two-characters',LIVE_BILLING_PREFLIGHT_ENABLED:'true',STRIPE_LIVE_ACCOUNT_ID:account.id,STRIPE_LIVE_RESTRICTED_KEY:'rk_live_fictional_fixture_only',LIVE_SUBSCRIPTION_POLICY:JSON.stringify(policy),DB:{prepare(){return {all:async()=>({success:true,results:[]})};}}};
 return {env,policy,account,calls:[],override:null};
}
async function inspect(f,req=request){
 return inspectLiveSubscriptionReadiness({env:f.env,request:req,fetcher:async(url,options)=>{
  f.calls.push(url);assert.equal(options.method,'GET');assert.equal(options.redirect,'manual');
  assert.equal(options.headers.Authorization,'Bearer rk_live_fictional_fixture_only');
  if(url.endsWith('/account'))return Response.json(f.account);
  const p=Object.values(f.policy.prices).find(p=>url.endsWith('/prices/'+p.providerPriceId));
  assert.ok(p);
  return Response.json({object:'price',id:p.providerPriceId,livemode:true,active:true,currency:'usd',unit_amount:p.amountMinor,type:'recurring',recurring:{interval:'month',interval_count:1,usage_type:'licensed'},billing_scheme:'per_unit',...f.override});
 }});
}
test('live catalog must use both exact fixed monthly prices, without duplicates',()=>{
 const f=fixture();assert.equal(verifiedLivePricePolicy(f.policy).length,2);
 const p=structuredClone(f.policy);p.prices.business.amountMinor=2800;assert.equal(verifiedLivePricePolicy(p),null);
 delete p.prices.business;assert.equal(verifiedLivePricePolicy(p),null);
 const q=structuredClone(f.policy);q.prices.business.providerPriceId=q.prices.business_plus.providerPriceId;assert.equal(verifiedLivePricePolicy(q),null);
 const old=structuredClone(f.policy);old.prices.professional={amountMinor:1500,providerPriceId:'price_retired_fixture'};assert.equal(verifiedLivePricePolicy(old),null);
 assert.equal(verifiedLivePricePolicy('not JSON'),null);
 const prior=structuredClone(f.policy);prior.prices.business.amountMinor=2900;prior.prices.business_plus.amountMinor=5900;assert.equal(verifiedLivePricePolicy(prior),null);
});
test('preflight verifies account and both live prices with read-only requests',async()=>{
 const f=fixture();assert.deepEqual(await inspect(f),{ready:true,reason:'catalog_verified'});assert.equal(f.calls.length,3);
});
test('disabled, sandbox, preview and missing configuration never call provider',async()=>{
 for(const change of [f=>{f.env.LIVE_BILLING_PREFLIGHT_ENABLED='false';},f=>{f.env.STRIPE_LIVE_RESTRICTED_KEY='sk_test_fixture';},f=>{f.env.DB={prepare:()=>({all:async()=>({success:true,results:[{id:1}]})})};}]){
  const f=fixture();change(f);assert.equal((await inspect(f)).ready,false);assert.equal(f.calls.length,0);
 }
 const f=fixture();assert.equal((await inspect(f,new Request('https://businesscheck.pages.dev/account'))).ready,false);assert.equal(f.calls.length,0);
});
test('invalid account or price mode/amount/interval prevents release',async()=>{
 for(const change of [f=>{f.account.charges_enabled=false;},f=>{f.account.id='acct_other';},f=>{f.override={livemode:false};},f=>{f.override={unit_amount:1};},f=>{f.override={recurring:{interval:'year',interval_count:1,usage_type:'licensed'}};}]){const f=fixture();change(f);assert.equal((await inspect(f)).ready,false);}
});
test('provider failure reports fixed diagnostics without passing provider response through',async()=>{
 const f=fixture();const result=await inspectLiveSubscriptionReadiness({env:f.env,request,fetcher:async()=>new Response('confidential provider details',{status:403})});assert.deepEqual(result,{ready:false,reason:'provider_read_failed'});
});
