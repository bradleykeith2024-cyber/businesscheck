// Stripe webhook signature verification, before JSON parsing.
// Reference: https://docs.stripe.com/webhooks/signature
// A verified event is NOT proof of current payment status; retrieve provider
// objects and reconcile them before invoking any billing mutation.
async function verifyStripeEvent({rawBody,signature,secret,now},livemode,createdCeiling=now+300){
 if(!(rawBody instanceof Uint8Array)||rawBody.length===0||rawBody.length>1048576||typeof signature!=='string'||signature.length>4096||typeof secret!=='string'||!/^whsec_[A-Za-z0-9_]+$/.test(secret)||!Number.isSafeInteger(now)||now<0)return null;
 const timestamps=[],signatures=[];
 for(const field of signature.split(',')){
  const entry=field.trim();
  if(entry.startsWith('t='))timestamps.push(entry.slice(2));
  if(entry.startsWith('v1='))signatures.push(entry.slice(3));
 }
 if(timestamps.length!==1||!/^\d{1,12}$/.test(timestamps[0])||signatures.length<1||signatures.length>8||!signatures.every(s=>/^[a-fA-F0-9]{64}$/.test(s)))return null;
 const timestamp=Number(timestamps[0]);
 if(Math.abs(now-timestamp)>300)return null;
 const prefix=new TextEncoder().encode(timestamps[0]+'.');
 const signed=new Uint8Array(prefix.length+rawBody.length);
 signed.set(prefix);signed.set(rawBody,prefix.length);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 let verified=false;
 for(const hex of signatures){
  const bytes=Uint8Array.from(hex.match(/../g),part=>parseInt(part,16));
  if(await crypto.subtle.verify('HMAC',key,bytes,signed))verified=true;
 }
 if(!verified)return null;
 let event;
 try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(rawBody));}catch{return null;}
 if(event?.object!=='event'||event.livemode!==livemode||event.account!=null||event.context!=null||!/^evt_[A-Za-z0-9_]{1,196}$/.test(event.id??'')||typeof event.type!=='string'||!Number.isSafeInteger(event.created)||event.created<0||event.created>createdCeiling||!event.data?.object)return null;
 return event;
}

// Mode is fixed by the server entry point, never supplied by an incoming event.
export function verifyStripeSandboxEvent(args){return verifyStripeEvent(args,false);}
export function verifyStripeLiveEvent(args){return verifyStripeEvent(args,true);}

// Only the independently gated staging clock handler may use this verifier.
// HMAC delivery timestamp tolerance remains actual wall time (never simulated).
// No live-mode or non-renewal event is accepted by this alternate verifier.
export async function verifyStripeSandboxClockEvent(args){
 const e=await verifyStripeEvent(args,false,args.now+35*86400+300);
 return e?.type==='invoice.paid'&&e.data.object?.object==='invoice'&&e.data.object?.billing_reason==='subscription_cycle'?e:null;
}
