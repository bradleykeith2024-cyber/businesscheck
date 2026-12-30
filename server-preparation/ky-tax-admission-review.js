// Private operator-reviewed Kentucky-only admission candidate. Opt-in only;
// never treats Kentucky evidence as approval of nationwide or international sales.
// This validates the shape/freshness of evidence references, not tax law.
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const time=v=>Number.isSafeInteger(v)&&v>=0;
const ref=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const refs=['ownerScopeReviewRef','businessFactsReviewRef','productReviewRef','stateReviewRef','localReviewRef','registrationReviewRef'];
const keys=['country','region','scope','version','reviewedAt','expiresAt','productTaxCode','collection',...refs];
function policy(raw,now){
 if(!time(now)||typeof raw!=='string'||raw.length>8192)return null;
 try{
  const p=JSON.parse(raw);
  if(!exact(p,keys)||p.country!=='US'||p.region!=='KY'||p.scope!=='kentucky_only'||
   p.collection!=='required'||!ref(p.version)||!time(p.reviewedAt)||!time(p.expiresAt)||
   p.reviewedAt>now||p.expiresAt<=now||p.expiresAt>p.reviewedAt+31*86400||
   !/^txcd_[0-9]{8}$/.test(p.productTaxCode)||p.productTaxCode==='txcd_00000000'||!refs.every(k=>ref(p[k])))return null;
  return p;
 }catch{return null;}
}
export function inspectKyTaxAdmissionReview(raw,now){
 const p=policy(raw,now);
 return {reviewComplete:!!p,kentuckyReady:false,nationwideReady:false,paymentAllowed:false,
  reason:p?'provider_enforcement_and_release_checks_required':'review_unavailable'};
}
export function reviewedKyTaxTreatment(raw,now,location){
 const p=policy(raw,now);
 if(!p||location?.country!=='US'||location.region!=='KY')return null;
 return {country:'US',region:'KY',disposition:'collect',approvedZeroReasons:[],policyVersion:p.version,paymentAllowed:false};
}
