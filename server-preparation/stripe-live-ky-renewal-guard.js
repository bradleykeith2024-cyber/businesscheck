// Server-only pre-charge proof for the proposed Kentucky renewal hold.
// Stripe sandbox verified pause_collection=keep_as_draft (resumes_at=null),
// draft auto_advance=false and explicit finalization with auto_advance=false.
// This does NOT create/finalize/pay an invoice, resume a subscription, or
// authorize collection. Live scheduler, durable release attempts, and payment
// execution must still be integrated and reviewed.
import {PUBLIC_ORIGIN} from './public-registration.js';
import {reviewedKyTaxTreatment} from './ky-tax-admission-review.js';
import {matchesKyAdmissionAddress} from './stripe-live-saved-tax-address.js';
import {isLaunchSubscriptionPrice} from './launch-catalog.js';
import {verifyKyUnpaidDefaultInvoicePayment} from './stripe-live-ky-renewal-payment-proof.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';

const mode='stripe_automatic_exclusive';
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const id=(v,p)=>typeof v==='string'&&v.startsWith(p)&&v.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const empty=v=>Array.isArray(v)&&v.length===0;
const object=(v,type,expected)=>v?.object===type&&v.livemode===true&&v.id===expected;
const blocked=()=>({candidateReady:false,paymentAllowed:false,reason:'renewal_precharge_review_required'});
const policyKey=env=>typeof env.LIVE_KY_ADDRESS_DIGEST_KEY==='string'&&/^[a-f0-9]{64}$/.test(env.LIVE_KY_ADDRESS_DIGEST_KEY)?Uint8Array.from(env.LIVE_KY_ADDRESS_DIGEST_KEY.match(/../g),x=>parseInt(x,16)):null;
const validTax=(v,base)=>v?.type==='tax_rate_details'&&v.tax_behavior==='exclusive'&&v.taxability_reason==='standard_rated'&&id(v.tax_rate_details?.tax_rate,'txr_')&&Number.isSafeInteger(v.amount)&&v.amount>0&&v.taxable_amount===base;
function exactTaxes(invoice,line,base){
 // KY-only initial policy supports the exact standard-rated state charge.
 // A changed tax structure or zero tax needs explicit review, not local math.
 if(!Array.isArray(invoice.total_taxes)||invoice.total_taxes.length!==1||!Array.isArray(line.taxes)||line.taxes.length!==1)return null;
 const a=invoice.total_taxes[0],b=line.taxes[0];
 if(!validTax(a,base)||!validTax(b,base)||a.amount!==b.amount||a.tax_rate_details.tax_rate!==b.tax_rate_details.tax_rate)return null;
 return a.amount;
}

export async function verifyHeldKyRenewalSnapshot({receipt,customer,subscription,invoice,privateDigestKey,now,phase}={}){
 try{
  if(!['draft','open'].includes(phase)||!time(now)||!receipt||receipt.region!=='KY'||!local(receipt.attempt_id)||!local(receipt.workspace_id)||!local(receipt.account_id)||
   !id(receipt.customer_id,'cus_')||!id(receipt.provider_subscription_id,'sub_')||!id(receipt.provider_price_id,'price_')||!isLaunchSubscriptionPrice(receipt.plan_key,receipt.amount_minor)||
   !time(receipt.period_end)||receipt.period_end>now||now-receipt.period_end>7*86400)return blocked();
  const base=receipt.amount_minor,start=receipt.period_end,sid=receipt.provider_subscription_id,cid=receipt.customer_id;
  if(!object(customer,'customer',cid)||customer.deleted===true||customer.shipping!==null||customer.tax_exempt!=='none'||customer.tax?.provider!=='stripe'||customer.tax.automatic_tax!=='supported'||
   customer.tax.location?.country!=='US'||customer.tax.location.state!=='KY'||customer.tax.location.source!=='billing_address'||
   customer.metadata?.businesscheck_workspace!==receipt.workspace_id||customer.metadata?.businesscheck_provision!==receipt.provision_id||
   !await matchesKyAdmissionAddress({receipt,address:customer.address,privateDigestKey}))return blocked();
  if(!object(subscription,'subscription',sid)||subscription.customer!==cid||subscription.status!=='active'||subscription.collection_method!=='charge_automatically'||
   subscription.pause_collection?.behavior!=='keep_as_draft'||subscription.pause_collection.resumes_at!==null||subscription.cancel_at_period_end!==false||subscription.cancel_at!==null||subscription.ended_at!==null||
   subscription.automatic_tax?.enabled!==true||subscription.automatic_tax?.liability?.type!=='self'||!empty(subscription.default_tax_rates)||
   subscription.metadata?.checkout_id!==receipt.attempt_id||subscription.metadata?.workspace_id!==receipt.workspace_id||subscription.metadata?.tax_mode!==mode||subscription.metadata?.purpose!=='subscription'||
   !id(invoice?.id,'in_')||subscription.latest_invoice!==invoice.id)return blocked();
  const items=subscription.items;
  if(items?.has_more!==false||!Array.isArray(items.data)||items.data.length!==1)return blocked();
  const item=items.data[0],price=item?.price;
  if(!id(item?.id,'si_')||item.quantity!==1||price?.id!==receipt.provider_price_id||price.livemode!==true||price.unit_amount!==base||price.currency!=='usd'||price.tax_behavior!=='exclusive'||
   price.recurring?.interval!=='month'||price.recurring.interval_count!==1||price.recurring.usage_type!=='licensed'||item.current_period_start!==start||
   !time(item.current_period_end)||item.current_period_end-start<28*86400||item.current_period_end-start>32*86400)return blocked();
  if(!object(invoice,'invoice',invoice.id)||invoice.customer!==cid||invoice.parent?.type!=='subscription_details'||invoice.parent.subscription_details?.subscription!==sid||
   invoice.billing_reason!=='subscription_cycle'||invoice.status!==phase||invoice.auto_advance!==false||invoice.collection_method!=='charge_automatically'||
   invoice.attempted!==false||invoice.attempt_count!==0||invoice.amount_paid!==0||invoice.currency!=='usd'||invoice.customer_tax_exempt!=='none'||invoice.customer_shipping!==null||
   invoice.shipping_cost!==null||invoice.amount_shipping!==0||invoice.starting_balance!==0||invoice.ending_balance!==0||invoice.pre_payment_credit_notes_amount!==0||invoice.post_payment_credit_notes_amount!==0||
   !empty(invoice.default_tax_rates)||!empty(invoice.total_discount_amounts)||!empty(invoice.total_pretax_credit_amounts)||
   invoice.automatic_tax?.enabled!==true||invoice.automatic_tax.status!=='complete'||invoice.automatic_tax.provider!=='stripe'||invoice.automatic_tax.liability?.type!=='self'||
   invoice.subtotal!==base||invoice.subtotal_excluding_tax!==base||invoice.total_excluding_tax!==base||
   !await matchesKyAdmissionAddress({receipt,address:invoice.customer_address,privateDigestKey}))return blocked();
  // Finalization can create an incomplete PaymentIntent; no payment attempt is
  // allowed. Before a future pay call, a separate exact invoice-payment read
  // must verify that intent's status/ownership and no competing payment.
  if(phase==='draft'&&invoice.status_transitions?.finalized_at!==null||phase==='open'&&!time(invoice.status_transitions?.finalized_at))return blocked();
  if(invoice.status_transitions?.paid_at!==null||invoice.status_transitions?.marked_uncollectible_at!==null||invoice.status_transitions?.voided_at!==null)return blocked();
  const lines=invoice.lines;
  if(lines?.has_more!==false||!Array.isArray(lines.data)||lines.data.length!==1)return blocked();
  const line=lines.data[0],parent=line?.parent?.subscription_item_details;
  if(line?.quantity!==1||line.amount!==base||line.pricing?.price_details?.price!==receipt.provider_price_id||line.parent.type!=='subscription_item_details'||
   parent?.subscription!==sid||parent.subscription_item!==item.id||parent.proration!==false||line.period?.start!==start||line.period.end!==item.current_period_end||
   !empty(line.discount_amounts)||!empty(line.pretax_credit_amounts))return blocked();
  const tax=exactTaxes(invoice,line,base),gross=base+tax;
  if(tax===null||!Number.isSafeInteger(gross)||invoice.total!==gross||invoice.amount_due!==gross||invoice.amount_remaining!==gross)return blocked();
  return {candidateReady:true,paymentAllowed:false,reason:phase==='draft'?'verified_held_draft':'verified_held_finalized_invoice',
   baseMinor:base,taxMinor:tax,grossMinor:gross,currency:'USD',periodStart:start,periodEnd:item.current_period_end};
 }catch{return blocked();}
}

// Read exact durable ownership and previous paid-through, then read the
// authenticated provider account/customer/subscription/invoice. No provider
// mutation, raw address, fingerprint, or customer ID leaves this function.
async function inspect({env,request,subscriptionId,invoiceId,phase,now,fetcher=fetch}={},release=false){
 try{
  if(new URL(request.url).origin!==PUBLIC_ORIGIN||env.LIVE_KY_RENEWAL_REHEARSAL_ENABLED!=='true'||
   (release?(env.LIVE_KY_RENEWAL_EXECUTION_ENABLED!=='true'||env.LIVE_KY_RENEWAL_RELEASE_READY!=='true'):(env.LIVE_CHECKOUT_ENABLED!=='false'||env.PUBLIC_REGISTRATION_ENABLED!=='false'))||
   env.LIVE_TAX_MODE!==mode||env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||!id(subscriptionId,'sub_')||!id(invoiceId,'in_')||!time(now)||
   !reviewedKyTaxTreatment(env.LIVE_KY_TAX_REVIEW,now,{country:'US',region:'KY'})||!/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')||
   !id(env.STRIPE_LIVE_ACCOUNT_ID,'acct_')||!policyKey(env)||!env.DB)return blocked();
  const db=env.DB,marker=await db.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0||await taxSandboxSchema(db)!=='installed')return blocked();
  const r=await db.prepare(`SELECT k.*,p.provision_id,a.plan_key,a.provider_price_id,a.amount_minor,b.period_end,b.provider_subscription_id
   FROM billing_accounts b JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id
   JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id
   JOIN checkout_tax_modes m ON m.attempt_id=a.id JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id
   JOIN live_ky_customer_provisions p ON p.workspace_id=k.workspace_id
   JOIN memberships o ON o.workspace_id=a.workspace_id AND o.account_id=a.account_id AND o.role='owner'
   WHERE b.provider_subscription_id=? AND b.provider_customer_id=k.customer_id AND i.customer_id=k.customer_id AND b.plan_key=a.plan_key AND b.status='active'
   AND m.environment='live' AND m.mode=? AND a.state='completed' AND p.state='ready' AND p.customer_id=k.customer_id AND p.account_id=k.account_id
   AND p.provider_account_id=k.provider_account_id AND k.provider_account_id=?
   AND NOT EXISTS(SELECT 1 FROM account_restrictions x WHERE x.account_id=a.account_id AND x.kind IN ('permanent','paid_cooldown') AND x.revoked_at IS NULL AND x.starts_at<=? AND (x.ends_at IS NULL OR x.ends_at>?))
   AND NOT EXISTS(SELECT 1 FROM subscription_tax_payments t WHERE t.invoice_id=?)
   AND NOT EXISTS(SELECT 1 FROM refund_reviews f WHERE f.workspace_id=b.workspace_id AND f.status IN ('pending','approved'))
   `).bind(subscriptionId,mode,env.STRIPE_LIVE_ACCOUNT_ID,now,now,invoiceId).first();
  if(!r||r.provider_subscription_id!==subscriptionId||r.provider_account_id!==env.STRIPE_LIVE_ACCOUNT_ID||!id(r.customer_id,'cus_'))return blocked();
  async function get(path){
   const res=await fetcher('https://api.stripe.com/v1/'+path,{method:'GET',redirect:'manual',headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive'},signal:AbortSignal.timeout(10000)});
   if(!res.ok)throw Error('Provider unavailable');return res.json();
  }
  const account=await get('account');if(account?.object!=='account'||account.id!==env.STRIPE_LIVE_ACCOUNT_ID||account.livemode===false)return blocked();
  const [customer,subscription,invoice]=await Promise.all([get('customers/'+r.customer_id+'?expand%5B%5D=tax'),get('subscriptions/'+subscriptionId),get('invoices/'+invoiceId)]);
  if(invoice?.id!==invoiceId)return blocked();
  const snapshot=await verifyHeldKyRenewalSnapshot({receipt:r,customer,subscription,invoice,privateDigestKey:policyKey(env),now,phase});
  if(!snapshot.candidateReady)return snapshot;
  const binding=release?{attemptId:r.attempt_id,ownerAccountId:r.account_id,workspaceId:r.workspace_id,customerId:r.customer_id,subscriptionId,invoiceId}:{};
  if(phase!=='open')return {...snapshot,...binding};
  // Future explicit payment needs a single default InvoicePayment and a
  // saved card attached to this customer, never a competing/partial payment.
  // Refuse legacy Sources and let a future reviewed pay adapter specify this
  // exact payment method. No payment intent is confirmed here.
  if(invoice.default_source!==null||subscription.default_source!==null||customer.default_source!==null)return blocked();
  const paymentMethodId=invoice.default_payment_method??subscription.default_payment_method??customer.invoice_settings?.default_payment_method;
  if(!id(paymentMethodId,'pm_'))return blocked();
  const invoicePayments=await get('invoice_payments?invoice='+invoiceId+'&limit=2');
  const paymentId=invoicePayments?.data?.length===1?invoicePayments.data[0]?.payment?.payment_intent:null;
  if(!id(paymentId,'pi_'))return blocked();
  const [paymentIntent,paymentMethod]=await Promise.all([get('payment_intents/'+paymentId),get('payment_methods/'+paymentMethodId)]);
  const verified=verifyKyUnpaidDefaultInvoicePayment({invoiceId,customerId:r.customer_id,grossMinor:snapshot.grossMinor,invoicePayments,paymentIntent,paymentMethodId,paymentMethod});
  if(!verified.verified)return blocked();
  return {...snapshot,...binding,invoicePaymentVerified:true,...(release?{invoicePaymentId:verified.invoicePaymentId,paymentId:verified.paymentId,paymentMethodId}:{})};
 }catch{return blocked();}
}
export async function inspectHeldKyRenewal(args){return inspect(args);}
// Internal only: exact provider IDs are needed by the privileged, durable
// release adapter. Never route this private proof into a browser response.
export async function inspectHeldKyRenewalForRelease(args){return inspect(args,true);}
