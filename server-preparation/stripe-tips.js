import {sandboxReturnUrl} from './stripe-return-url.js';
import {validTipAmount,completeTip} from './voluntary-tips.js';
import {verifyStripeSandboxEvent} from './stripe-webhook-signature.js';
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_-]{1,200}$/.test(v);

const configOk=secret=>typeof secret==='string'&&/^sk_test_[A-Za-z0-9_]+$/.test(secret);
async function request(secret,fetcher,path,body,key){
 const r=await fetcher('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil',...(body?{'Content-Type':'application/x-www-form-urlencoded','Idempotency-Key':key}:{})},redirect:'manual',signal:AbortSignal.timeout(10000),...(body?{body:body.toString()}:{})});
 if(!r.ok)throw Error('Stripe tip requires reconciliation');
 const data=await r.json();
 if(data.livemode!==false)throw Error('Unexpected Stripe mode');
 return data;
}
// Only a durable, explicitly opted-in server reservation may create a tip.
export async function createStripeTipCheckout({reservation,workspace,secret,enabled,origin,fetcher=fetch}){
 const returnUrl=sandboxReturnUrl(origin);
 const attempt=reservation?.attemptId,amount=reservation?.amountMinor;
 if(enabled!==true||!configOk(secret)||reservation?.allowed!==true||!valid(attempt,'')||!valid(workspace,'')||!validTipAmount(amount)||reservation.idempotencyKey!=='businesscheck/tip/'+attempt)throw Error('Invalid tip reservation');
 const body=new URLSearchParams({mode:'payment',success_url:returnUrl,cancel_url:returnUrl,'payment_method_types[0]':'card','line_items[0][quantity]':'1','line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(amount),'line_items[0][price_data][product_data][name]':'Optional one-time BusinessCheck tip','adaptive_pricing[enabled]':'false','automatic_tax[enabled]':'false',allow_promotion_codes:'false',client_reference_id:attempt,'metadata[tip_id]':attempt,'metadata[workspace_id]':workspace,'metadata[purpose]':'tip','payment_intent_data[metadata][tip_id]':attempt,'payment_intent_data[metadata][workspace_id]':workspace,'payment_intent_data[metadata][purpose]':'tip'});
 const s=await request(secret,fetcher,'checkout/sessions',body,reservation.idempotencyKey);
 if(s.object!=='checkout.session'||s.status!=='open'||s.mode!=='payment'||s.client_reference_id!==attempt||s.metadata?.tip_id!==attempt||s.metadata?.workspace_id!==workspace||s.metadata?.purpose!=='tip'||s.currency!=='usd'||s.amount_total!==amount||!valid(s.id,'cs_test_')||typeof s.url!=='string')throw Error('Unexpected tip checkout');
 const url=new URL(s.url);
 if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||url.pathname!=='/c/pay/'+s.id)throw Error('Unexpected checkout URL');
 return {sessionId:s.id,url:s.url};
}
export async function readStripeTipPayment({event,secret,fetcher=fetch}){
 if(!configOk(secret)||event?.livemode!==false||event.type!=='checkout.session.completed'||!valid(event.id,'evt_')||!Number.isSafeInteger(event.created))return null;
 const sessionId=event.data?.object?.id;
 if(!valid(sessionId,'cs_test_'))return null;
 const s=await request(secret,fetcher,'checkout/sessions/'+sessionId);
 const attemptId=s.metadata?.tip_id,workspaceId=s.metadata?.workspace_id,amount=s.amount_total;
 if(s.id!==sessionId||s.object!=='checkout.session'||s.status!=='complete'||s.mode!=='payment'||s.payment_status!=='paid'||s.currency!=='usd'||!validTipAmount(amount)||s.amount_subtotal!==amount||s.subscription!=null||s.metadata?.purpose!=='tip'||!valid(attemptId,'')||s.client_reference_id!==attemptId||!valid(workspaceId,'')||!valid(s.payment_intent,'pi_'))return null;
 const pi=await request(secret,fetcher,'payment_intents/'+s.payment_intent);
 if(pi.id!==s.payment_intent||pi.object!=='payment_intent'||pi.status!=='succeeded'||pi.currency!=='usd'||pi.amount_received!==amount||pi.metadata?.tip_id!==attemptId||pi.metadata?.workspace_id!==workspaceId||pi.metadata?.purpose!=='tip'||!valid(pi.latest_charge,'ch_'))return null;
 const ch=await request(secret,fetcher,'charges/'+pi.latest_charge);
 if(ch.id!==pi.latest_charge||ch.object!=='charge'||ch.payment_intent!==pi.id||ch.currency!=='usd'||ch.amount!==amount||ch.amount_captured!==amount||ch.paid!==true||ch.captured!==true||ch.refunded!==false||ch.amount_refunded!==0||ch.disputed!==false||ch.payment_method_details?.type!=='card'||!Number.isSafeInteger(ch.created)||ch.created>event.created)return null;
 return {eventId:event.id,attemptId,sessionId,workspaceId,paymentId:pi.id,purpose:'tip',mode:'payment',paymentStatus:'paid',currency:'USD',amountMinor:amount,paidAt:ch.created};
}
export async function reconcileStripeTip({db,rawBody,signature,webhookSecret,secret,enabled,now,fetcher=fetch}){
 if(enabled!==true||!db)return {applied:false,reason:'sandbox_disabled'};
 const event=await verifyStripeSandboxEvent({rawBody,signature,secret:webhookSecret,now});
 if(!event)return {applied:false,reason:'invalid_signature'};
 if(event.type!=='checkout.session.completed')return {applied:false,reason:'unsupported_event'};
 const snapshot=await readStripeTipPayment({event,secret,fetcher});
 if(!snapshot)return {applied:false,reason:'reconciliation_required'};
 return completeTip(db,{snapshot,now});
}
