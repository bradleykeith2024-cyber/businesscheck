// Server-only proposal. This module checks completeness of an independently
// reviewed, private policy; it never determines legal nexus or taxability,
// contacts authorities, calculates tax, stores customer addresses, creates
// checkout sessions, or authorizes a charge.
export const usTaxRegions=Object.freeze('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ').sort());
const regions=new Set(usTaxRegions);
const zeroReasons=new Set(['not_collecting','not_subject_to_tax','product_exempt','zero_rated','product_exempt_holiday','portion_product_exempt']);
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const validTime=v=>Number.isSafeInteger(v)&&v>=0;
const reviewedRef=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const stateKeys=['region','nexus','taxability','registration','disposition','zeroReasons','localReviewRef','stateReviewRef'];
const rootKeys=['country','scope','version','reviewedAt','expiresAt','businessFactsReviewRef','productReviewRef','productTaxCode','states'];
function approvedState(s){
 if(!exact(s,stateKeys)||!regions.has(s.region)||!reviewedRef(s.localReviewRef)||!reviewedRef(s.stateReviewRef)||!Array.isArray(s.zeroReasons)||
    new Set(s.zeroReasons).size!==s.zeroReasons.length||s.zeroReasons.some(x=>!zeroReasons.has(x)))return false;
 // A registration and obligation alone are insufficient; explicitly reviewed
 // taxable SaaS AND local-jurisdiction coverage must be documented by the
 // operator. References are opaque IDs for private reviewed evidence.
 if(s.disposition==='collect')return s.nexus==='collection_required'&&s.taxability==='taxable'&&s.registration==='active'&&s.zeroReasons.length===0;
 // No-collection is a legal review conclusion, never inferred from a provider
 // zero. If no registration is required, Stripe can report not_collecting.
 // Separate product-level exemption paths require explicit treatment.
 if(s.disposition!=='no_collection'||s.zeroReasons.length===0)return false;
 if(s.zeroReasons.includes('not_collecting'))return s.zeroReasons.length===1&&s.nexus==='collection_not_required'&&s.registration==='not_required'&&['taxable','not_subject','exempt'].includes(s.taxability);
 return s.nexus==='collection_not_required'&&s.registration==='not_required'&&['not_subject','exempt'].includes(s.taxability);
}
// Return only safe counts/regions; never disclose review refs, business facts,
// tax IDs, or private config. Completeness does not equate to payment readiness.
// A fully reviewed policy is short-lived; renewing it requires new review.
export function inspectUsTaxAdmissionReview(raw,now){
 const unavailable={reviewComplete:false,nationwideReady:false,reviewedCount:0,pendingRegions:[...usTaxRegions],reason:'review_unavailable'};
 if(!validTime(now)||typeof raw!=='string'||raw.length>32768)return unavailable;
 try{
  const p=JSON.parse(raw);
  if(!exact(p,rootKeys)||p.country!=='US'||p.scope!=='50_states_and_dc'||!reviewedRef(p.version)||!validTime(p.reviewedAt)||!validTime(p.expiresAt)||p.reviewedAt>now||p.expiresAt<=now||p.expiresAt>p.reviewedAt+31*86400||
     !reviewedRef(p.businessFactsReviewRef)||!reviewedRef(p.productReviewRef)||!/^txcd_[0-9]{8}$/.test(p.productTaxCode)||p.productTaxCode==='txcd_00000000'||!Array.isArray(p.states)||p.states.length>usTaxRegions.length)return unavailable;
  if(new Set(p.states.map(s=>s?.region)).size!==p.states.length||p.states.some(s=>!regions.has(s?.region)))return unavailable;
  const accepted=new Set(p.states.filter(approvedState).map(s=>s.region));
  const pendingRegions=usTaxRegions.filter(x=>!accepted.has(x));
  return {reviewComplete:pendingRegions.length===0,nationwideReady:false,reviewedCount:accepted.size,pendingRegions,reason:pendingRegions.length?'review_pending':'catalog_and_pre_payment_location_validation_required'};
 }catch{return unavailable;}
}
// Pure candidate location rule: input is a location already independently
// resolved and bound to the provider payment flow by a future server adapter,
// NOT a browser declaration. No permission to pay is returned.
export function reviewedUsTaxTreatment(raw,now,location){
 const check=inspectUsTaxAdmissionReview(raw,now);
 if(!check.reviewComplete||!location||location.country!=='US'||!regions.has(location.region))return null;
 const p=JSON.parse(raw),s=p.states.find(s=>s.region===location.region);
 return {country:'US',region:s.region,disposition:s.disposition,approvedZeroReasons:[...s.zeroReasons],policyVersion:p.version,paymentAllowed:false};
}
