import {PUBLIC_ORIGIN} from './public-registration.js';
import {authenticatedAccount} from './sessions.js';

export const validBillingId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export const liveBillingReply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});

// Existing customers must be able to cancel or request refunds when new
// checkout/registration is paused. These server-owned flags are independent.
export async function liveBillingAccess(env,request,flag){
 if(env[flag]!=='true'||env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB||new URL(request.url).origin!==PUBLIC_ORIGIN)return null;
 try{
  const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return null;
  return env.DB;
 }catch{return null;}
}
export async function liveBillingContext(env,request,flag){
 const db=await liveBillingAccess(env,request,flag);
 if(!db)return {error:liveBillingReply({error:'Billing service unavailable.'},503)};
 const now=Math.floor(Date.now()/1000);
 const account=await authenticatedAccount(db,request,now);
 if(!account)return {error:liveBillingReply({error:'Unauthorized.'},401)};
 return {db,now,account};
}
export async function readBillingJson(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error('Invalid body');
 const r=request.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});let size=0,s='';
 try{while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>2048){await r.cancel();throw Error('Too large');}s+=d.decode(value,{stream:true});}const b=JSON.parse(s+d.decode());if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Invalid request');return b;}finally{r.releaseLock();}
}

// Portal exposes all billing records for a Stripe customer. Never generate
// one if the same customer appears in another workspace, even historically.
export async function liveOwnedCustomer(db,{account,workspace,now}){
 if(!validBillingId(account)||!validBillingId(workspace)||!Number.isSafeInteger(now))return null;
 const billing=await db.prepare(`SELECT b.provider_customer_id FROM billing_accounts b JOIN memberships m ON m.workspace_id=b.workspace_id WHERE b.workspace_id=? AND m.account_id=? AND m.role='owner'
 AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=m.account_id AND r.kind='permanent' AND r.revoked_at IS NULL AND r.starts_at<=?)
 AND EXISTS(SELECT 1 FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id WHERE i.customer_id=b.provider_customer_id AND a.workspace_id=b.workspace_id AND substr(a.provider_session_id,1,8)='cs_live_')
 AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id WHERE i.customer_id=b.provider_customer_id AND (a.workspace_id<>b.workspace_id OR substr(a.provider_session_id,1,8)<>'cs_live_'))
 AND NOT EXISTS(SELECT 1 FROM billing_accounts b2 WHERE b2.provider_customer_id=b.provider_customer_id AND b2.workspace_id<>b.workspace_id)`).bind(workspace,account,now).first();
 return /^cus_[A-Za-z0-9_]{1,196}$/.test(billing?.provider_customer_id??'')?billing.provider_customer_id:null;
}
