import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectUsTaxAdmissionReview,reviewedUsTaxTreatment,usTaxRegions} from '../server-preparation/us-tax-admission-review.js';
const now=1800000000;
// All dispositions are deliberately fabricated *test fixtures*. They are NOT
// assertions about any state's actual taxability or registration law.
function fixture(){
 return {country:'US',scope:'50_states_and_dc',version:'fixture-policy',reviewedAt:now-1,expiresAt:now+86400,businessFactsReviewRef:'fixture-facts',productReviewRef:'fixture-product',productTaxCode:'txcd_10103001',
  states:usTaxRegions.map(region=>({region,nexus:region==='KY'?'collection_required':'collection_not_required',taxability:'taxable',registration:region==='KY'?'active':'not_required',disposition:region==='KY'?'collect':'no_collection',zeroReasons:region==='KY'?[]:['not_collecting'],stateReviewRef:'fixture-state-'+region,localReviewRef:'fixture-local-'+region}))};
}
test('nationwide state review requires all 50 states and DC; KY evidence alone never admits nationwide',()=>{
 assert.equal(usTaxRegions.length,51);
 const x=fixture();x.states=x.states.filter(s=>s.region==='KY');
 const r=inspectUsTaxAdmissionReview(JSON.stringify(x),now);
 assert.equal(r.reviewComplete,false);assert.equal(r.nationwideReady,false);assert.equal(r.reviewedCount,1);assert.equal(r.pendingRegions.length,50);
 assert.equal(reviewedUsTaxTreatment(JSON.stringify(x),now,{country:'US',region:'KY'}),null);
});
test('fictional complete review yields state-specific candidate treatment only, never authorizes customer payment',()=>{
 const raw=JSON.stringify(fixture());const r=inspectUsTaxAdmissionReview(raw,now);
 assert.deepEqual(r,{reviewComplete:true,nationwideReady:false,reviewedCount:51,pendingRegions:[],reason:'catalog_and_pre_payment_location_validation_required'});
 assert.deepEqual(reviewedUsTaxTreatment(raw,now,{country:'US',region:'KY'}),{country:'US',region:'KY',disposition:'collect',approvedZeroReasons:[],policyVersion:'fixture-policy',paymentAllowed:false});
 assert.deepEqual(reviewedUsTaxTreatment(raw,now,{country:'US',region:'CA'}).approvedZeroReasons,['not_collecting']);
 assert.equal(reviewedUsTaxTreatment(raw,now,{country:'CA',region:'ON'}),null);
 assert.equal(reviewedUsTaxTreatment(raw,now,{country:'US',region:'PR'}),null);
});
test('missing business facts, overdue, stale, malformed, duplicate or extra jurisdiction and invalid product refuse review',()=>{
 for(const kind of ['facts','stale','future','extra','duplicate','product','expiry','scope']){
  const p=fixture();
  if(kind==='facts')delete p.businessFactsReviewRef;
  if(kind==='stale')p.expiresAt=now;
  if(kind==='future')p.reviewedAt=now+1;
  if(kind==='extra')p.states[0].region='PR';
  if(kind==='duplicate')p.states[0].region=p.states[1].region;
  if(kind==='product')p.productTaxCode='txcd_00000000';
  if(kind==='expiry')p.expiresAt=now+32*86400;
  if(kind==='scope')p.scope='international';
  const raw=JSON.stringify(p);assert.equal(inspectUsTaxAdmissionReview(raw,now).reviewComplete,false,kind);
  assert.equal(reviewedUsTaxTreatment(raw,now,{country:'US',region:'KY'}),null);
 }
});
test('a provider zero cannot substitute for nexus or local review, and collection requires exact active registration',()=>{
 for(const kind of ['local','state','active','reason','nexus','exempt','registration']){
  const p=fixture(),ky=p.states.find(s=>s.region==='KY'),other=p.states.find(s=>s.region==='IN');
  if(kind==='local')other.localReviewRef='';
  if(kind==='state')other.stateReviewRef='';
  if(kind==='active')ky.registration='not_required';
  if(kind==='reason')other.zeroReasons=['not_collecting','product_exempt'];
  if(kind==='nexus')other.nexus='collection_required';
  if(kind==='exempt')other.zeroReasons=['product_exempt'];
  if(kind==='registration')other.registration='active';
  const raw=JSON.stringify(p);assert.equal(inspectUsTaxAdmissionReview(raw,now).reviewedCount,50,kind);
  assert.equal(reviewedUsTaxTreatment(raw,now,{country:'US',region:'KY'}),null);
 }
});
