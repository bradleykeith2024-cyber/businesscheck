// Explicitly isolated, short-lived sandbox renewal simulation only.
// A Stripe test-clock event is not a normal wall-clock payment or live readiness evidence.
import {stripeId,controlledTaxPair} from './stripe-tax-sandbox-checkout.js';
const day=86400,local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v),time=v=>Number.isSafeInteger(v)&&v>=0;
const canonical='https://businesscheck-staging.pages.dev';
const keys=['account','workspace','attemptId','customerId','subscriptionId','clockId','previousEnd','allowedThrough'];
export function checkedSandboxRenewalClockConfig(env,origin,wall){
 if(origin!==canonical||!time(wall)||env.PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_ENABLED!=='true'||env.PAYMENT_SANDBOX_ENABLED!=='false'||env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED!=='false'||env.PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED!=='true'||env.PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED!=='true'||env.PAYMENT_SANDBOX_TAX_MODE!=='stripe_automatic_exclusive'||!stripeId(env.STRIPE_TEST_EXPECTED_ACCOUNT_ID,'acct_'))return null;
 let x,pairs;
 try{const raw=env.PAYMENT_SANDBOX_TAX_RENEWAL_CLOCK_BINDINGS;if(typeof raw!=='string'||raw.length>8192)return null;x=JSON.parse(raw);pairs=JSON.parse(env.PAYMENT_SANDBOX_TAX_TEST_PAIRS);}catch{return null;}
 if(!x||Object.keys(x).length!==3||x.expectedAccountId!==env.STRIPE_TEST_EXPECTED_ACCOUNT_ID||!time(x.expiresAt)||x.expiresAt<=wall||x.expiresAt>wall+day||!Array.isArray(x.bindings)||x.bindings.length<1||x.bindings.length>2)return null;
 const valid=b=>b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===keys.length&&keys.every(k=>Object.hasOwn(b,k))&&
  local(b.account)&&local(b.workspace)&&local(b.attemptId)&&stripeId(b.customerId,'cus_')&&stripeId(b.subscriptionId,'sub_')&&stripeId(b.clockId,'clock_')&&
  controlledTaxPair(pairs,b.account,b.workspace)&&time(b.previousEnd)&&b.previousEnd>wall&&b.previousEnd<=wall+32*day&&time(b.allowedThrough)&&b.allowedThrough>=b.previousEnd&&b.allowedThrough<=b.previousEnd+3*day;
 if(!x.bindings.every(valid)||!['workspace','attemptId','customerId','subscriptionId','clockId'].every(k=>new Set(x.bindings.map(b=>b[k])).size===x.bindings.length))return null;
 return x.bindings;
}
export function bindingForSandboxClockEvent(event,bindings){
 const o=event?.data?.object,sid=o?.parent?.subscription_details?.subscription;
 if(event?.livemode!==false||event.type!=='invoice.paid'||o?.object!=='invoice'||!stripeId(o.id,'in_')||o.billing_reason!=='subscription_cycle'||o.parent?.type!=='subscription_details'||!Array.isArray(bindings))return null;
 return bindings.find(b=>sid===b.subscriptionId&&o.customer===b.customerId&&o.test_clock===b.clockId)??null;
}
export async function sandboxRenewalClockSchemaVerified(db){
 const r=await db.prepare(`SELECT
 (SELECT count(*) FROM sqlite_master WHERE type='table' AND name='sandbox_tax_renewal_clock_evidence') AS tables,
 (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('sandbox_tax_renewal_clock_guard','sandbox_tax_renewal_clock_no_update','sandbox_tax_renewal_clock_no_delete')) AS guards`).bind().first();
 return r?.tables===1&&r?.guards===3;
}
export async function verifiedSandboxRenewalClock({get,binding,a,sub,inv,event,wall}){
 const b=binding;
 if(!b||a.id!==b.attemptId||a.account_id!==b.account||a.workspace_id!==b.workspace||a.period_end!==b.previousEnd||
  a.provider_customer_id!==b.customerId||a.provider_subscription_id!==b.subscriptionId||
  sub.customer!==b.customerId||sub.id!==b.subscriptionId||sub.test_clock!==b.clockId||sub.latest_invoice!==inv.id||
  inv.customer!==b.customerId||inv.test_clock!==b.clockId||inv.parent?.subscription_details?.subscription!==b.subscriptionId||
  inv.id!==event.data.object.id||event.data.object.test_clock!==b.clockId)return null;
 const [customer,clock]=await Promise.all([get('customers/'+b.customerId),get('test_helpers/test_clocks/'+b.clockId)]);
 if(customer?.object!=='customer'||customer.id!==b.customerId||customer.livemode!==false||customer.deleted===true||customer.test_clock!==b.clockId||
  clock?.object!=='test_helpers.test_clock'||clock.id!==b.clockId||clock.livemode!==false||clock.status!=='ready'||!time(clock.frozen_time)||
  clock.frozen_time<b.previousEnd||clock.frozen_time>b.allowedThrough||clock.frozen_time<=wall||!time(event.created)||event.created>clock.frozen_time+300)return null;
 return {clockId:b.clockId,wallVerifiedAt:wall,frozenTime:clock.frozen_time,eventCreated:event.created};
}
