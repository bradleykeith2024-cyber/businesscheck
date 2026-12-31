// Draft route classifier. Tax-marked or durably tax-owned events never
// enter the legacy no-tax path, including when tax configuration is missing.
// Only call after verifying the live signature and production DB marker.
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
const mode='stripe_automatic_exclusive';
const valid=(s,p)=>typeof s==='string'&&s.startsWith(p)&&s.length>p.length&&/^[A-Za-z0-9_]{1,200}$/.test(s);
const obj=(o,id,t)=>o?.id===id&&o.object===t&&o.livemode===true;
const checkout=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired','checkout.session.async_payment_failed']);
const paid=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','invoice.paid']);
const lifecycle=new Set(['invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted']);
const refund=new Set(['refund.created','refund.updated','refund.failed','charge.refunded']);
const marked=o=>o?.metadata?.tax_mode===mode||o?.parent?.subscription_details?.metadata?.tax_mode===mode||o?.automatic_tax?.enabled===true;
const isTax=r=>r?.environment==='live'&&r.mode===mode;
const disposition=(row,mark,event)=>{
 if(row&&!isTax(row))return 'blocked';
 if(!row)return mark?'blocked':'legacy';
 if(paid.has(event.type))return 'tax_paid';
 if(event.type==='checkout.session.expired')return 'tax_expiry';
 if(lifecycle.has(event.type))return 'tax_lifecycle';
 if(refund.has(event.type))return ['refund.created','refund.updated'].includes(event.type)?'tax_refund':'tax_pending';
 // Disputes/fraud warnings use the gross-aware risk observation only, never
 // a refund completion. Async failure/creation/other tax lifecycle remains pending.
 if(event.type.startsWith('charge.dispute.')||event.type.startsWith('radar.early_fraud_warning.'))return 'tax_risk';
 return 'tax_pending';
};
export async function classifyLiveTaxEvent({db,event,getReader,taxConfigured=false}){
 try{
  const o=event?.data?.object;if(event?.livemode!==true||!o)return 'blocked';
  const schema=await taxSandboxSchema(db);
  const mark=marked(o);
  if(schema==='absent')return mark||taxConfigured?'blocked':'legacy';
  if(schema!=='installed')return 'blocked';
  if(checkout.has(event.type)){
   if(!valid(o.id,'cs_live_'))return 'blocked';
   const row=await db.prepare('SELECT m.mode,m.environment FROM checkout_tax_modes m JOIN checkout_attempts a ON a.id=m.attempt_id WHERE a.provider_session_id=?').bind(o.id).first();
   // Inspect current provider state when there is no durable tax reservation,
   // even if the signed event omitted tax metadata.
   if(row)return disposition(row,mark,event);
   const get=await getReader(),s=await get('checkout/sessions/'+o.id);
   if(!obj(s,o.id,'checkout.session'))return 'blocked';
   return disposition(null,mark||marked(s),event);
  }
  if(event.type==='invoice.paid'||event.type==='invoice.payment_failed'||event.type.startsWith('customer.subscription.')){
   const get=await getReader();let sid=o.id,providerMark=mark;
   if(event.type.startsWith('invoice.')){
    if(!valid(sid,'in_'))return 'blocked';
    const inv=await get('invoices/'+sid);if(!obj(inv,sid,'invoice')||inv.parent?.type!=='subscription_details')return 'blocked';
    providerMark ||= marked(inv);sid=inv.parent.subscription_details?.subscription;
   }
   if(!valid(sid,'sub_'))return 'blocked';
   const sub=await get('subscriptions/'+sid);if(!obj(sub,sid,'subscription'))return 'blocked';
   providerMark ||= marked(sub);
   const row=await db.prepare('SELECT m.mode,m.environment FROM checkout_tax_modes m JOIN initial_subscription_activations i ON i.attempt_id=m.attempt_id WHERE i.subscription_id=?').bind(sid).first();
   return disposition(row,providerMark,event);
  }
  if(refund.has(event.type)||event.type.startsWith('charge.dispute.')||event.type.startsWith('radar.early_fraud_warning.')){
   const get=await getReader();let cid=o.id,pi,providerMark=mark;
   if(event.type!=='charge.refunded'){
    const isRefund=event.type.startsWith('refund.'),isDispute=event.type.startsWith('charge.dispute.');
    const prefix=isRefund?'re_':isDispute?'du_':'issfr_',path=isRefund?'refunds/':isDispute?'disputes/':'radar/early_fraud_warnings/',type=isRefund?'refund':isDispute?'dispute':'radar.early_fraud_warning';
    if(!valid(o.id,prefix))return 'blocked';
    const x=await get(path+o.id);
    if(x?.id!==o.id||x.object!==type||(isRefund?x.livemode===false:x.livemode!==true))return 'blocked';
    cid=x.charge;pi=x.payment_intent;providerMark ||= marked(x);
   }
   if(!valid(cid,'ch_'))return 'blocked';
   const ch=await get('charges/'+cid);
   if(!obj(ch,cid,'charge')||!valid(ch.payment_intent,'pi_')||pi!=null&&pi!==ch.payment_intent)return 'blocked';
   providerMark ||= marked(ch);
   const row=await db.prepare('SELECT m.mode,m.environment FROM checkout_tax_modes m JOIN subscription_tax_payments t ON t.attempt_id=m.attempt_id WHERE t.payment_id=?').bind(ch.payment_intent).first();
   return disposition(row,providerMark,event);
  }
  return 'blocked';
 }catch{return 'blocked';}
}
