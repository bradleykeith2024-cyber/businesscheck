import {launchSubscriptionPrices} from './launch-catalog.js';
// Proposed Stripe Tax Basic reconciliation component. NOT connected to any
// checkout, webhook, database or provider call. Invoke only after authenticating
// the provider and verifying payment identity, ownership and full capture.
// Do not calculate tax locally, infer a customer's tax exemption or accept
// zero tax merely because automatic calculation reports complete.
const minor=x=>Number.isSafeInteger(x)&&x>=0;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const empty=x=>x==null||(Array.isArray(x)&&x.length===0);
const id=(s,prefix)=>typeof s==='string'&&s.startsWith(prefix)&&/^[A-Za-z0-9_]{1,200}$/.test(s);
const US_REGIONS=new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' '));
const positiveReasons=new Set(['standard_rated','reduced_rated','portion_standard_rated','portion_reduced_rated','proportionally_rated','taxable_basis_reduced']);
const zeroReasons=new Set(['not_collecting','not_subject_to_tax','product_exempt','zero_rated','product_exempt_holiday','portion_product_exempt']);

function jurisdiction(a){
 // Initial release candidate supports verified US billing locations only.
 // The raw address and postal code are used for comparison, never returned.
 if(!obj(a)||a.country!=='US'||!US_REGIONS.has(a.state)||typeof a.postal_code!=='string'||!/^\d{5}(?:-\d{4})?$/.test(a.postal_code))return null;
 return {country:a.country,region:a.state,zip:a.postal_code.slice(0,5)};
}
function taxEntries(entries,base,location,reviewedZeroTaxRules){
 if(!Array.isArray(entries)||!entries.length||entries.length>20)return null;
 let tax=0;
 const keys=[];
 for(const e of entries){
  if(!obj(e)||e.type!=='tax_rate_details'||e.tax_behavior!=='exclusive'||!minor(e.amount)||!minor(e.taxable_amount)||e.taxable_amount>base||
   !id(e.tax_rate_details?.tax_rate,'txr_'))return null;
  const reason=e.taxability_reason;
  if(e.amount>0){
   if(e.taxable_amount===0||!positiveReasons.has(reason))return null;
  }else{
   // Zero tax per component requires a separately reviewed exact jurisdiction
   // and reason (including not_collecting). Customer exemptions and reverse
   // charges require a separate verified exemption workflow; not this path.
   if(!zeroReasons.has(reason)||!reviewedZeroTaxRules.some(r=>obj(r)&&r.country===location.country&&r.region===location.region&&r.reason===reason))return null;
  }
  tax+=e.amount;if(!minor(tax))return null;
  keys.push(JSON.stringify([e.tax_rate_details.tax_rate,e.tax_behavior,reason,e.amount,e.taxable_amount]));
 }
 if(new Set(keys).size!==keys.length)return null;
 return {tax,keys:keys.sort(),reasons:[...new Set(entries.map(x=>x.taxability_reason))].sort()};
}
const equalKeys=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const completeTax=x=>obj(x)&&x.enabled===true&&x.status==='complete'&&(x.liability==null||x.liability.type==='self');

// This function deliberately does not certify entitlement or tax registration.
// It verifies consistency of the money/tax portion of the provider snapshot.
// The caller must supply the reviewed catalog price (not a browser amount),
// explicit collection jurisdiction approval for positive tax, jurisdiction/reason
// approval for zero-tax components, and the
// authenticated provider objects. Purchased plan, currency, invoice/payment
// identity, charge capture, role and replay checks remain mandatory elsewhere.
export function verifyExclusiveTaxEvidence({price,invoice,subscription,checkoutSession=null,initial,reviewedCollectionRegions=[],reviewedZeroTaxRules=[]}={}){
 if(typeof initial!=='boolean'||!obj(price)||!obj(invoice)||!obj(subscription)||!Array.isArray(reviewedZeroTaxRules)||!Array.isArray(reviewedCollectionRegions))return null;
 const base=price.unit_amount;
 if(!Object.values(launchSubscriptionPrices).includes(base)||price.currency!=='usd'||price.tax_behavior!=='exclusive'||!id(price.id,'price_')||
  !completeTax(invoice.automatic_tax)||subscription.automatic_tax?.enabled!==true||
  (subscription.automatic_tax.liability!=null&&subscription.automatic_tax.liability.type!=='self')||
  !empty(invoice.default_tax_rates)||!empty(subscription.default_tax_rates)||
  !empty(invoice.total_discount_amounts)||!empty(invoice.total_pretax_credit_amounts)||
  invoice.customer_shipping!=null||invoice.shipping_cost!=null||invoice.amount_shipping!==0||
  invoice.starting_balance!==0||invoice.ending_balance!==0||
  invoice.customer_tax_exempt!=='none'||invoice.currency!=='usd'||
  invoice.billing_reason!==(initial?'subscription_create':'subscription_cycle')||
  invoice.status!=='paid'||invoice.subtotal!==base||invoice.subtotal_excluding_tax!==base||
  invoice.total_excluding_tax!==base||invoice.amount_remaining!==0||
  invoice.pre_payment_credit_notes_amount!==0||invoice.post_payment_credit_notes_amount!==0)return null;
 if(!id(invoice.id,'in_')||subscription.latest_invoice!==invoice.id||
  invoice.parent?.type!=='subscription_details'||invoice.parent.subscription_details?.subscription!==subscription.id||
  !id(subscription.id,'sub_')||!id(invoice.customer,'cus_')||invoice.customer!==subscription.customer)return null;
 const loc=jurisdiction(invoice.customer_address);if(!loc)return null;
 const lines=invoice.lines;
 if(lines?.has_more!==false||!Array.isArray(lines.data)||lines.data.length!==1)return null;
 const line=lines.data[0];
 if(line?.quantity!==1||line.amount!==base||line.pricing?.price_details?.price!==price.id||
  line.parent?.type!=='subscription_item_details'||line.parent.subscription_item_details?.proration!==false||
  !empty(line.discount_amounts)||!empty(line.pretax_credit_amounts))return null;
 const item=subscription.items;
 if(item?.has_more!==false||!Array.isArray(item.data)||item.data.length!==1||
  item.data[0]?.quantity!==1||item.data[0]?.price?.id!==price.id||
  item.data[0]?.price?.unit_amount!==base||item.data[0]?.price?.tax_behavior!=='exclusive'||
  line.parent.subscription_item_details?.subscription_item!==item.data[0]?.id)return null;
 const invoiceTax=taxEntries(invoice.total_taxes,base,loc,reviewedZeroTaxRules);
 const lineTax=taxEntries(line.taxes,base,loc,reviewedZeroTaxRules);
 if(!invoiceTax||!lineTax||!equalKeys(invoiceTax.keys,lineTax.keys))return null;
 // Positive provider tax is not permission to collect in an unreviewed state.
 // The caller supplies only currently verified collection registrations; do
 // not derive that list from a billing address or from Stripe's calculation.
 const collecting=reviewedCollectionRegions.some(r=>obj(r)&&r.country===loc.country&&r.region===loc.region);
 if((invoiceTax.tax>0&&!collecting)||(collecting&&invoiceTax.reasons.includes('not_collecting')))return null;
 const gross=base+invoiceTax.tax;
 if(!minor(gross)||invoice.total!==gross||invoice.amount_due!==gross||invoice.amount_paid!==gross)return null;
 if(initial){
  const s=checkoutSession;
  if(!obj(s)||!completeTax(s.automatic_tax)||s.mode!=='subscription'||s.status!=='complete'||s.payment_status!=='paid'||
   s.invoice!==invoice.id||s.subscription!==subscription.id||s.customer!==invoice.customer||s.currency!=='usd'||
   s.amount_subtotal!==base||s.amount_total!==gross||s.total_details?.amount_tax!==invoiceTax.tax||
   s.total_details?.amount_discount!==0||s.total_details?.amount_shipping!==0||
   s.shipping_cost!=null||s.shipping_details!=null||s.collected_information?.shipping_details!=null||
   s.customer_details?.tax_exempt!=='none')return null;
  const sloc=jurisdiction(s.customer_details?.address);
  if(!sloc||sloc.country!==loc.country||sloc.region!==loc.region||sloc.zip!==loc.zip)return null;
 }else if(checkoutSession!==null)return null;
 return {invoiceId:invoice.id,baseMinor:base,taxMinor:invoiceTax.tax,grossMinor:gross,currency:'USD',
  country:loc.country,region:loc.region,taxabilityReasons:invoiceTax.reasons,taxMode:'stripe_automatic_exclusive'};
}
