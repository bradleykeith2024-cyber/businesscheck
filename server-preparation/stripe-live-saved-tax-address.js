// Candidate only: use a Stripe-validated saved Customer v1 billing address
// and disable Checkout address updates. No provider write, customer creation,
// session URL, or permission to collect payment is returned by this module.
// Callers must independently authenticate the owner, prove the live account,
// read the exact Customer directly from Stripe and hold a durable exclusive
// workspace/customer/attempt lock; these are not browser claims.
import {reviewedKyTaxTreatment} from './ky-tax-admission-review.js';
import {reviewedUsTaxTreatment} from './us-tax-admission-review.js';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const provider=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const field=s=>typeof s==='string'&&s.length>0&&s.length<=200&&s===s.trim()&&!/[\x00-\x1f\x7f]/.test(s);
const refused={candidateReady:false,paymentAllowed:false,reason:'saved_address_review_required'};
const deny=()=>({...refused});
const exact=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
function canonicalAddress(a){
 if(a?.country!=='US'||!field(a.line1)||!field(a.city)||!/^\d{5}(-\d{4})?$/.test(a.postal_code)||! /^[A-Z]{2}$/.test(a.state)||a.line2!=null&&a.line2!==''&&!field(a.line2))return null;
 return [a.country,a.state,a.postal_code,a.city,a.line1,a.line2??''];
}
async function fingerprint(key,values){
 const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const h=await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(JSON.stringify(values)));
 return [...new Uint8Array(h)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
// Recompute an immutable KY receipt against a frozen billing-address snapshot.
// Receipt expiry controls session creation, not later settlement or renewal.
// Policy changes and address changes need a separately reviewed admission.
export async function matchesKyAdmissionAddress({receipt,address,privateDigestKey}={}){
 try{
  if(!receipt||receipt.region!=='KY'||!local(receipt.account_id)||!local(receipt.workspace_id)||!local(receipt.attempt_id)||
   !provider(receipt.provider_account_id,'acct_')||!provider(receipt.customer_id,'cus_')||!field(receipt.policy_version)||
   !/^[a-f0-9]{64}$/.test(receipt.address_digest??'')||!(privateDigestKey instanceof Uint8Array)||privateDigestKey.length<32||privateDigestKey.length>64)return false;
  const a=canonicalAddress(address);if(!a||a[1]!=='KY')return false;
  const d=await fingerprint(privateDigestKey,[receipt.provider_account_id,receipt.account_id,receipt.workspace_id,receipt.attempt_id,receipt.customer_id,'kentucky_only',receipt.policy_version,...a]);
  // Exact fixed-length comparison without logging or returning either digest.
  let diff=0;for(let i=0;i<64;i++)diff|=d.charCodeAt(i)^receipt.address_digest.charCodeAt(i);
  return diff===0;
 }catch{return false;}
}
// A result is not a legal tax opinion or a provider-enforced payment lock.
// The provider's not_collecting value is only acceptable for a separately
// reviewed no-collection region. The provider status alone proves nothing.
export async function prepareSavedTaxAddressCandidate({rawPolicy,now,customerObservedAt,liveAccountId,observedAccountId,verifiedProductTaxCode,binding,customer,privateDigestKey,priorEvidence=null,admissionScope='50_states_and_dc'}={}){
 try{
  if(!time(now)||!time(customerObservedAt)||customerObservedAt>now||now-customerObservedAt>60||
   !provider(liveAccountId,'acct_')||liveAccountId!==observedAccountId||
   !binding||!local(binding.workspaceId)||!local(binding.accountId)||!local(binding.attemptId)||!provider(binding.customerId,'cus_')||
   !(privateDigestKey instanceof Uint8Array)||privateDigestKey.length<32||privateDigestKey.length>64)return deny();
  if(customer?.object!=='customer'||customer.id!==binding.customerId||customer.livemode!==true||customer.deleted===true||
   customer.shipping!=null||customer.tax_exempt!=='none'||!Object.hasOwn(customer,'shipping'))return deny();
  const address=canonicalAddress(customer.address);if(!address)return deny();
  // Require Stripe's expanded, computed tax location to match the validated
  // saved billing address. A supported status alone may resolve somewhere
  // else (e.g. an IP or payment method address). No alternate source is accepted.
  const loc=customer.tax?.location;
  if(customer.tax?.provider!=='stripe'||loc?.source!=='billing_address'||loc.country!==address[0]||loc.state!==address[1])return deny();
  const location={country:loc.country,region:loc.state};
  const treatment=admissionScope==='50_states_and_dc'?reviewedUsTaxTreatment(rawPolicy,now,location):
   admissionScope==='kentucky_only'?reviewedKyTaxTreatment(rawPolicy,now,location):null;
  if(!treatment)return deny();
  const policy=JSON.parse(rawPolicy);
  if(policy.productTaxCode!==verifiedProductTaxCode)return deny();
  const providerStatus=customer.tax?.automatic_tax;
  if(treatment.disposition==='collect'&&providerStatus!=='supported')return deny();
  if(treatment.disposition==='no_collection'&&
    (treatment.approvedZeroReasons.includes('not_collecting')?!['not_collecting','supported'].includes(providerStatus):providerStatus!=='supported'))return deny();
  const digest=await fingerprint(privateDigestKey,[liveAccountId,binding.accountId,binding.workspaceId,binding.attemptId,binding.customerId,admissionScope,treatment.policyVersion,...address]);
  const core={accountId:binding.accountId,workspaceId:binding.workspaceId,attemptId:binding.attemptId,customerId:binding.customerId,policyVersion:treatment.policyVersion,
   country:'US',region:address[1],admissionScope,addressDigest:digest};
  // A later pre-POST read must be fresh and must match the earlier reservation,
  // including exact saved address, owner, selected customer and policy.
  let evidence={...core,expiresAt:Math.min(policy.expiresAt,now+300)};
  if(priorEvidence){
   if(!time(priorEvidence.expiresAt)||priorEvidence.expiresAt<=now||priorEvidence.expiresAt>policy.expiresAt||priorEvidence.expiresAt>now+300)return deny();
   const {expiresAt,...prior}=priorEvidence;
   if(!exact(core,prior))return deny();
   evidence={...core,expiresAt};
  }
  return {
   candidateReady:true,paymentAllowed:false,reason:'provider_enforcement_rehearsal_required',
   evidence, // server-only; do not log or expose the keyed fingerprint or IDs
   checkoutContract:{customer:binding.customerId,automatic_tax:{enabled:true},customer_update:{address:'never',shipping:'never'},billing_address_collection:'auto'},
   disposition:treatment.disposition,approvedZeroReasons:treatment.approvedZeroReasons
  };
 }catch{return deny();}
}
