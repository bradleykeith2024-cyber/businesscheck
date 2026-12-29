// Controlled sandbox-only lifecycle dispatch. No mutation on early refund
// cancellation; that payment remains held until reviewed tax report evidence.
// Ordinary subscription notices retain the existing paid-period safeguards.
import {controlledTaxPair,taxSandboxReader,taxMode,stripeId} from './stripe-tax-sandbox-checkout.js';
import {reconcileStripeNotice} from './stripe-subscription-notices.js';
const stop=reason=>({applied:false,reason});
export async function reconcileTaxSandboxLifecycle({db,event,pairs,secret,expectedAccountId,now,fetcher=fetch,...args}){
 try{
  const o=event.data.object;
  const get=await taxSandboxReader({secret,expectedAccountId,fetcher});
  let sid=o.id;
  if(event.type==='invoice.payment_failed'){
   if(!stripeId(o.id,'in_'))return stop('reconciliation_required');
   const inv=await get('invoices/'+o.id);
   if(inv?.object!=='invoice'||inv.id!==o.id||inv.parent?.type!=='subscription_details')return stop('reconciliation_required');
   sid=inv.parent.subscription_details.subscription;
  }
  if(!stripeId(sid,'sub_'))return stop('reconciliation_required');
  const sub=await get('subscriptions/'+sid);
  if(sub?.object!=='subscription'||sub.id!==sid||sub.metadata?.purpose!=='subscription'||sub.metadata?.tax_mode!==taxMode||!stripeId(sub.customer,'cus_'))return stop('reconciliation_required');
  const a=await db.prepare(`SELECT a.*,m.mode,m.environment,i.subscription_id,i.customer_id,i.paid_at
   FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
   LEFT JOIN initial_subscription_activations i ON i.attempt_id=a.id
   WHERE a.id=? AND a.workspace_id=?`).bind(sub.metadata.checkout_id,sub.metadata.workspace_id).first();
  if(a?.mode!==taxMode||a.environment!=='sandbox'||!controlledTaxPair(pairs,a.account_id,a.workspace_id)||!['open','completed'].includes(a.state)||
   (a.subscription_id!=null&&(a.subscription_id!==sid||a.customer_id!==sub.customer)))return stop('reconciliation_required');
  if(event.type==='customer.subscription.updated'&&typeof event.data.previous_attributes?.cancel_at_period_end!=='boolean'&&a.state==='open')return stop('unrelated_update');
  if(event.type==='customer.subscription.deleted'&&sub.status==='canceled'&&a.state==='completed'){
   const observation=await db.prepare(`SELECT o.payment_id FROM sandbox_tax_refund_observations o
    JOIN subscription_tax_payments t ON t.payment_id=o.payment_id WHERE t.subscription_id=? AND t.customer_id=? AND t.attempt_id=?`).bind(sid,sub.customer,a.id).first();
   if(observation&&Number.isSafeInteger(sub.ended_at)&&sub.ended_at>=a.paid_at&&sub.ended_at<=now)return stop('refund_tax_report_pending');
  }
  if(a.state!=='completed')return stop('reconciliation_required');
  return reconcileStripeNotice({db,...args,secret,enabled:true,now,fetcher});
 }catch{return stop('reconciliation_required');}
}
