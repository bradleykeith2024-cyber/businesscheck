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

import {prepareSavedTaxAddressCandidate} from '../server-preparation/stripe-live-saved-tax-address.js';
function addressFixture(){
 const rawPolicy=JSON.stringify(fixture());
 return {rawPolicy,now,customerObservedAt:now,liveAccountId:'acct_fixture',observedAccountId:'acct_fixture',verifiedProductTaxCode:'txcd_10103001',
  binding:{workspaceId:'w',accountId:'owner',attemptId:'attempt',customerId:'cus_fixture'},
  customer:{id:'cus_fixture',object:'customer',livemode:true,shipping:null,tax_exempt:'none',address:{country:'US',state:'KY',postal_code:'40601',city:'Fictional',line1:'1 Example Street',line2:null},tax:{automatic_tax:'supported',provider:'stripe',location:{country:'US',source:'billing_address',state:'KY'}}},
  privateDigestKey:new Uint8Array(32).fill(1)};
}
test('saved verified Stripe address candidate includes immutable checkout contract but no payment permission or raw address',async()=>{
 const f=addressFixture(),r=await prepareSavedTaxAddressCandidate(f);
 assert.equal(r.candidateReady,true);assert.equal(r.paymentAllowed,false);
 assert.deepEqual(r.checkoutContract,{customer:'cus_fixture',automatic_tax:{enabled:true},customer_update:{address:'never',shipping:'never'},billing_address_collection:'auto'});
 assert.equal(r.disposition,'collect');assert.equal(r.evidence.region,'KY');assert.match(r.evidence.addressDigest,/^[a-f0-9]{64}$/);
 assert.equal(JSON.stringify(r).includes(f.customer.address.line1),false);
 assert.equal(JSON.stringify(r).includes(f.customer.address.postal_code),false);
 assert.equal((await prepareSavedTaxAddressCandidate({...f,now:now+30,customerObservedAt:now+30,priorEvidence:r.evidence})).evidence.addressDigest,r.evidence.addressDigest);
});
test('saved customer address admission rejects incomplete nationwide review, foreign addresses, stale reads, shipping override, wrong customer and unreviewed product',async()=>{
 for(const kind of ['policy','country','territory','zip','street','shipping','wrong_id','account','stale','tax','product','test_mode','exempt','key']){
  const f=addressFixture();
  if(kind==='policy'){const p=fixture();p.states=p.states.slice(0,50);f.rawPolicy=JSON.stringify(p);}
  if(kind==='country')f.customer.address.country='CA';
  if(kind==='territory')f.customer.address.state='PR';
  if(kind==='zip')f.customer.address.postal_code='bad';
  if(kind==='street')f.customer.address.line1='';
  if(kind==='shipping')f.customer.shipping={address:{country:'CA'}};
  if(kind==='wrong_id')f.customer.id='cus_other';
  if(kind==='account')f.observedAccountId='acct_other';
  if(kind==='stale')f.customerObservedAt=now-61;
  if(kind==='tax')f.customer.tax.automatic_tax='not_collecting';
  if(kind==='product')f.verifiedProductTaxCode='txcd_10000000';
  if(kind==='test_mode')f.customer.livemode=false;
  if(kind==='exempt')f.customer.tax_exempt='exempt';
  if(kind==='key')f.privateDigestKey=new Uint8Array(16);
  const r=await prepareSavedTaxAddressCandidate(f);assert.equal(r.candidateReady,false,kind);assert.equal(r.paymentAllowed,false,kind);
 }
});
test('reviewed no-collection candidate only accepts valid provider location and prior reservation matches within expiry',async()=>{
 const f=addressFixture();f.customer.address.state='IN';f.customer.tax.location.state='IN';f.customer.tax.automatic_tax='not_collecting';
 const r=await prepareSavedTaxAddressCandidate(f);
 assert.equal(r.candidateReady,true);assert.equal(r.disposition,'no_collection');assert.deepEqual(r.approvedZeroReasons,['not_collecting']);
 const changed={...f.customer,address:{...f.customer.address,line1:'2 Example Street'}};
 assert.equal((await prepareSavedTaxAddressCandidate({...f,customer:changed,priorEvidence:r.evidence})).candidateReady,false);
 assert.equal((await prepareSavedTaxAddressCandidate({...f,binding:{...f.binding,workspaceId:'other'},priorEvidence:r.evidence})).candidateReady,false);
 assert.equal((await prepareSavedTaxAddressCandidate({...f,now:now+301,customerObservedAt:now+301,priorEvidence:r.evidence})).candidateReady,false);
 assert.equal((await prepareSavedTaxAddressCandidate({...f,customer:{...f.customer,tax:{automatic_tax:'unrecognized'}}})).candidateReady,false);
});

test('saved billing address must match Stripe expanded resolved location and billing-address source',async()=>{
 for(const kind of ['missing','wrong_state','other_country','ip_source','provider','shipping_source']){
  const f=addressFixture();
  if(kind==='missing')delete f.customer.tax.location;
  if(kind==='wrong_state')f.customer.tax.location.state='IN';
  if(kind==='other_country')f.customer.tax.location.country='CA';
  if(kind==='ip_source')f.customer.tax.location.source='ip_address';
  if(kind==='shipping_source')f.customer.tax.location.source='shipping_destination';
  if(kind==='provider')f.customer.tax.provider='other';
  assert.equal((await prepareSavedTaxAddressCandidate(f)).candidateReady,false,kind);
 }
});
