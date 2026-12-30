import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectKyTaxAdmissionReview,reviewedKyTaxTreatment} from '../server-preparation/ky-tax-admission-review.js';
import {prepareSavedTaxAddressCandidate} from '../server-preparation/stripe-live-saved-tax-address.js';
import {inspectUsTaxAdmissionReview} from '../server-preparation/us-tax-admission-review.js';
const now=1800000000;
function policy(){return {country:'US',region:'KY',scope:'kentucky_only',version:'fictional-ky-1',
 reviewedAt:now-10,expiresAt:now+86400,productTaxCode:'txcd_10103001',collection:'required',
 ownerScopeReviewRef:'fictional-owner-review',businessFactsReviewRef:'fictional-facts-review',productReviewRef:'fictional-product-review',
 stateReviewRef:'fictional-state-review',localReviewRef:'fictional-local-review',registrationReviewRef:'fictional-registration-review'};}
function fixture(){
 return {rawPolicy:JSON.stringify(policy()),admissionScope:'kentucky_only',now,customerObservedAt:now,liveAccountId:'acct_fixture',observedAccountId:'acct_fixture',verifiedProductTaxCode:'txcd_10103001',
 binding:{workspaceId:'w',accountId:'owner',attemptId:'attempt',customerId:'cus_fixture'},privateDigestKey:new Uint8Array(32).fill(1),
 customer:{id:'cus_fixture',object:'customer',livemode:true,shipping:null,tax_exempt:'none',address:{country:'US',state:'KY',postal_code:'40601',city:'Fictional',line1:'1 Example Street',line2:null},
 tax:{automatic_tax:'supported',provider:'stripe',location:{country:'US',state:'KY',source:'billing_address'}}}};
}
test('reviewed Kentucky-only scope never establishes nationwide readiness or payment permission',()=>{
 const raw=JSON.stringify(policy());
 assert.deepEqual(inspectKyTaxAdmissionReview(raw,now),{reviewComplete:true,kentuckyReady:false,nationwideReady:false,paymentAllowed:false,reason:'provider_enforcement_and_release_checks_required'});
 assert.equal(inspectUsTaxAdmissionReview(raw,now).reviewComplete,false);
 assert.deepEqual(reviewedKyTaxTreatment(raw,now,{country:'US',region:'KY'}),{country:'US',region:'KY',disposition:'collect',approvedZeroReasons:[],policyVersion:'fictional-ky-1',paymentAllowed:false});
 for(const location of [{country:'US',region:'IN'},{country:'US',region:'DC'},{country:'CA',region:'KY'},{country:'US',region:'PR'}])assert.equal(reviewedKyTaxTreatment(raw,now,location),null);
});
test('policy refuses unreviewed local/state/registration/product facts, missing owner scope and stale or cross-region policy',()=>{
 for(const kind of ['local','state','registration','owner','product','facts','scope','state_code','expired','future','long','taxcode','collection','extra']){
  const p=policy();
  if(kind==='local')delete p.localReviewRef;
  if(kind==='state')p.stateReviewRef='';
  if(kind==='registration')delete p.registrationReviewRef;
  if(kind==='owner')delete p.ownerScopeReviewRef;
  if(kind==='product')delete p.productReviewRef;
  if(kind==='facts')delete p.businessFactsReviewRef;
  if(kind==='scope')p.scope='50_states_and_dc';
  if(kind==='state_code')p.region='IN';
  if(kind==='expired')p.expiresAt=now;
  if(kind==='future')p.reviewedAt=now+1;
  if(kind==='long')p.expiresAt=now+32*86400;
  if(kind==='taxcode')p.productTaxCode='txcd_00000000';
  if(kind==='collection')p.collection='not_collecting';
  if(kind==='extra')p.other='unexpected';
  assert.equal(inspectKyTaxAdmissionReview(JSON.stringify(p),now).reviewComplete,false,kind);
 }
});
test('explicit KY candidate requires actual resolved Kentucky billing address, no zero tax or shipping override',async()=>{
 const f=fixture(),r=await prepareSavedTaxAddressCandidate(f);
 assert.equal(r.candidateReady,true);assert.equal(r.paymentAllowed,false);assert.equal(r.evidence.admissionScope,'kentucky_only');assert.equal(r.evidence.region,'KY');
 assert.equal((await prepareSavedTaxAddressCandidate({...f,priorEvidence:r.evidence,now:now+1,customerObservedAt:now+1})).candidateReady,true);
 assert.equal((await prepareSavedTaxAddressCandidate({...f,admissionScope:'50_states_and_dc'})).candidateReady,false);
 for(const kind of ['out_of_state','provider_location','not_collecting','shipping','wrong_product','foreign','stale']){
  const g=fixture();
  if(kind==='out_of_state'){g.customer.address.state='IN';g.customer.tax.location.state='IN';}
  if(kind==='provider_location')g.customer.tax.location.state='IN';
  if(kind==='not_collecting')g.customer.tax.automatic_tax='not_collecting';
  if(kind==='shipping')g.customer.shipping={address:{country:'US',state:'IN'}};
  if(kind==='wrong_product')g.verifiedProductTaxCode='txcd_10000000';
  if(kind==='foreign'){g.customer.address.country='CA';g.customer.tax.location.country='CA';}
  if(kind==='stale')g.customerObservedAt=now-61;
  const x=await prepareSavedTaxAddressCandidate(g);assert.equal(x.candidateReady,false,kind);assert.equal(x.paymentAllowed,false,kind);
 }
});
