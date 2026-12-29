// Sandbox-only routing. Server config is never returned to a browser; the
// canonical staging host and marker remain mandatory in sandbox-access.js.
import {checkedTaxSandboxPolicy,controlledTaxPair,stripeId,taxMode} from './stripe-tax-sandbox-checkout.js';
const parse=v=>{try{return JSON.parse(v);}catch{return null;}};
export const taxModeRequested=env=>env.PAYMENT_SANDBOX_TAX_MODE!=null;
export function taxSandboxRouteConfig(env){
 if(env.PAYMENT_SANDBOX_TAX_MODE!==taxMode||env.PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED!=='true'||!stripeId(env.STRIPE_TEST_EXPECTED_ACCOUNT_ID,'acct_'))return null;
 const pairs=parse(env.PAYMENT_SANDBOX_TAX_TEST_PAIRS),policy=parse(env.PAYMENT_SANDBOX_TAX_POLICY);
 if(!Array.isArray(pairs)||!pairs.length||!controlledTaxPair(pairs,pairs[0]?.account,pairs[0]?.workspace)||!checkedTaxSandboxPolicy(policy))return null;
 return {pairs,policy,expectedAccountId:env.STRIPE_TEST_EXPECTED_ACCOUNT_ID,checkoutEnabled:env.PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED==='true'};
}
// Inspect schema on the already marker-verified staging binding. No SQL
// mutation; an incomplete proposal is a fail-closed operational error.
export async function taxSandboxSchema(db){
 const row=await db.prepare(`SELECT
  (SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('checkout_tax_modes','subscription_tax_payments','sandbox_tax_refund_observations')) AS n,
  (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('checkout_tax_mode_guard','checkout_tax_mode_no_update','checkout_tax_mode_no_delete','subscription_tax_payment_guard','subscription_tax_payment_no_update','subscription_tax_payment_no_delete','tax_initial_requires_evidence','tax_renewal_requires_evidence','subscription_tax_payment_apply','tax_refund_execution_requires_review','tax_refund_completion_requires_review','sandbox_tax_refund_observation_guard','sandbox_tax_refund_observation_immutable','sandbox_tax_refund_observation_no_delete')) AS guards,
  (SELECT COUNT(*) FROM sqlite_master WHERE type='trigger' AND name IN ('initial_subscription_apply','subscription_renewal_apply') AND instr(sql,'subscription_tax_payments')>0) AS gross_triggers`).bind().first();
 if(row?.n===0&&row?.guards===0&&row?.gross_triggers===0)return 'absent';
 if(row?.n===3&&row?.guards===14&&row?.gross_triggers===2)return 'installed';
 return 'incomplete';
}
const checkoutTypes=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired']);
const refundTypes=new Set(['refund.created','refund.updated']);
const lifecycle=new Set(['invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted']);
// Classify by signed provider metadata OR durable mode. A signed tax-marked
// event can NEVER fall through to legacy no-tax handlers, even if config has
// been removed. Unknown/missing references remain retryable, not successful.
export async function taxEventKind(db,event,schema){
 const o=event?.data?.object;
 if(!o)return 'legacy';
 const marked=o.metadata?.tax_mode===taxMode||o.parent?.subscription_details?.metadata?.tax_mode===taxMode;
 if(schema!=='installed'){
  if(marked)return 'blocked';
  if(schema==='incomplete'&&(checkoutTypes.has(event.type)||refundTypes.has(event.type)||lifecycle.has(event.type)||event.type==='invoice.paid'))return 'blocked';
  return 'legacy';
 }
 if(checkoutTypes.has(event.type)){
  const row=stripeId(o.id,'cs_test_')?await db.prepare("SELECT m.mode FROM checkout_tax_modes m JOIN checkout_attempts a ON a.id=m.attempt_id WHERE a.provider_session_id=?").bind(o.id).first():null;
  return marked||row?.mode===taxMode?'checkout':'legacy';
 }
 if(event.type==='invoice.paid'||lifecycle.has(event.type)){
  const sid=event.type.startsWith('customer.subscription.')?o.id:o.parent?.subscription_details?.subscription;
  const row=stripeId(sid,'sub_')?await db.prepare("SELECT m.mode FROM initial_subscription_activations i JOIN checkout_tax_modes m ON m.attempt_id=i.attempt_id WHERE i.subscription_id=?").bind(sid).first():null;
  if(marked||row?.mode===taxMode)return event.type==='invoice.paid'?'checkout':'lifecycle';
  return 'legacy';
 }
 if(refundTypes.has(event.type)){
  const row=stripeId(o.payment_intent,'pi_')?await db.prepare("SELECT t.payment_id FROM subscription_tax_payments t WHERE t.payment_id=?").bind(o.payment_intent).first():null;
  return marked||row?'refund':'legacy';
 }
 return 'legacy';
}
