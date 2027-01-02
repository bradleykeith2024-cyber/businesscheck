// REVIEW PROPOSAL ONLY; not imported by live or staging routes.
// The caller must supply vetted, immutable document bytes and a reviewed
// manifest pin, never browser-provided policy text. Tests use fictional text.
import {authenticatedAccount,sessionHash,readSessionToken} from './sessions.js';
import {hashAuthorizationState} from './oidc-flow.js';
import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {launchSubscriptionPrices} from './launch-catalog.js';
const origin='https://businesscheckai.com',issuer='https://accounts.google.com';
const documentKeys=['terms','privacy','refund','cancellation','checkout'];
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const local=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const version=v=>typeof v==='string'&&/^[A-Za-z0-9_.-]{1,64}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0;
const sha=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
const reject=()=>({accepted:false});
// Build independent of review state for local generation/checking of a
// candidate manifest pin. Fixed ordered fields avoid JSON key-order drift.
export async function compileConsentManifest(raw,documentTexts){
 try{
  const x=typeof raw==='string'?JSON.parse(raw):raw;
  if(!exact(x,['release','documents'])||!version(x.release)||!exact(x.documents,documentKeys)||!exact(documentTexts,documentKeys))return null;
  const documents={};
  for(const k of documentKeys){
   const d=x.documents[k],body=documentTexts[k];
   if(!exact(d,['version','sha256'])||!version(d.version)||!hex(d.sha256)||
    typeof body!=='string'||!body.trim()||new TextEncoder().encode(body).length>262144||await sha(body)!==d.sha256)return null;
   documents[k]={version:d.version,sha256:d.sha256};
  }
  const catalog={business:{amountMinor:launchSubscriptionPrices.business,currency:'USD',cadence:'month',seats:5},business_plus:{amountMinor:launchSubscriptionPrices.business_plus,currency:'USD',cadence:'month',seats:20}};
  if(catalog.business.amountMinor!==1900||catalog.business_plus.amountMinor!==4900)return null;
  const json=JSON.stringify({release:x.release,documents,catalog});
  return {digest:await sha(json),json};
 }catch{return null;}
}
export async function currentConsentManifest(env,documentTexts){
 if(env?.COMMERCIAL_CONSENT_REVIEWED!=='true'||!hex(env.COMMERCIAL_CONSENT_MANIFEST_SHA256))return null;
 const m=await compileConsentManifest(env.COMMERCIAL_CONSENT_MANIFEST,documentTexts);
 return m?.digest===env.COMMERCIAL_CONSENT_MANIFEST_SHA256?m:null;
}
async function context({env,request,documentTexts,kind,now}){
 if(!env?.DB||!time(now)||new URL(request.url).origin!==origin||
 env.CUSTOMER_AUTH_ENABLED!=='true'||env.WORKSPACE_PRIVACY_ENABLED!=='true'||
 env.PUBLIC_CUSTOMER_ACCESS_ENABLED!=='true'||env.OIDC_LOGIN_ENABLED!=='true'||env.OIDC_ISSUER!==issuer||
 env.OIDC_REDIRECT_URI!==origin+'/api/auth-callback'||env.OIDC_AUTHORIZATION_ENDPOINT!==issuer+'/o/oauth2/v2/auth'||
 !env.OIDC_CLIENT_ID||!env.OIDC_CLIENT_SECRET||typeof env.REGISTRATION_RATE_SECRET!=='string'||env.REGISTRATION_RATE_SECRET.length<32)return null;
 if(kind==='registration'&&env.PUBLIC_REGISTRATION_ENABLED!=='true')return null;
 if(kind==='checkout'&&(env.LIVE_CHECKOUT_ENABLED!=='true'||env.LIVE_TAX_MODE!=='stripe_automatic_exclusive'))return null;
 const m=await currentConsentManifest(env,documentTexts);
 if(!m)return null;
 const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
 if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length)return null;
 const schema=await env.DB.prepare(`SELECT (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('commercial_registration_intents','commercial_acceptances')) AS n,
 (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('commercial_acceptance_guard','commercial_acceptance_immutable','commercial_acceptance_no_delete','commercial_registration_intent_no_update')) AS guards`).bind().first();
 return schema?.n===2&&schema?.guards===4?m:null;
}
function explicit(body,m,kind){
 const keys=['action','manifestDigest','termsAccepted','privacyAcknowledged'];
 if(kind==='checkout')keys.push('recurringAccepted','workspace','plan');
 return exact(body,keys)&&body.action===(kind==='checkout'?'START_MONTHLY_SUBSCRIPTION':'CREATE_ACCOUNT')&&
 body.manifestDigest===m.digest&&body.termsAccepted===true&&body.privacyAcknowledged===true&&
 (kind==='registration'||body.recurringAccepted===true&&local(body.workspace)&&Object.hasOwn(launchSubscriptionPrices,body.plan));
}
const post=(request,path)=>request.method==='POST'&&new URL(request.url).pathname===path&&request.headers.get('Origin')===origin;
// Call from a future same-origin consent POST after storing normal OIDC
// transaction. The flow state/browser token and intentId are server-generated.
export async function recordRegistrationIntent({env,request,documentTexts,body,state,browserToken,intentId,now}){
 try{
  const m=await context({env,request,documentTexts,kind:'registration',now});
  if(!m||!post(request,'/api/register-consent')||!explicit(body,m,'registration')||!local(intentId))return reject();
  const stateHash=await hashAuthorizationState(state),browserHash=await hashAuthorizationState(browserToken);
  const r=await env.DB.prepare(`INSERT INTO commercial_registration_intents(intent_id,state_hash,browser_hash,manifest_digest,accepted_at,expires_at)
   SELECT ?,?,?,?,?,s.expires_at FROM oidc_login_state s WHERE s.state_hash=? AND s.browser_hash=? AND s.expires_at>? AND s.expires_at<=?
   RETURNING intent_id,manifest_digest`).bind(intentId,stateHash,browserHash,m.digest,now,stateHash,browserHash,now,now+600).run();
  return confirmedBillingWrite(r,{intent_id:intentId,manifest_digest:m.digest})?{accepted:true}:reject();
 }catch{return reject();}
}
// Call only AFTER verified OIDC code exchange and successful one-time state
// consumption. Never pass identity, state or generated ids directly from a
// public JSON body. Existing public/pilot accounts must not be marked as
// having agreed to a new policy merely because they sign in.
export async function provisionReviewedPublicAccount({env,request,documentTexts,identity,state,browserToken,ids,now}){
 try{
  const m=await context({env,request,documentTexts,kind:'registration',now});
  if(!m||request.method!=='GET'||new URL(request.url).pathname!=='/api/auth-callback'||identity?.issuer!==issuer||identity.emailVerified!==true||
  typeof identity.email!=='string'||identity.email.length>254||!/^\S+@\S+\.\S+$/.test(identity.email)||
  typeof identity.subject!=='string'||!identity.subject.trim()||identity.subject.length>512||!local(ids?.account)||!local(ids?.workspace))return {created:false,allowed:false};
  const url=new URL(request.url),states=url.searchParams.getAll('state'),codes=url.searchParams.getAll('code');
  const cookies=(request.headers.get('Cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith('__Host-bc_login='));
  if(states.length!==1||states[0]!==state||codes.length!==1||!codes[0]||codes[0].length>4096||url.searchParams.has('error')||cookies.length!==1||cookies[0]!=='__Host-bc_login='+browserToken)return {created:false,allowed:false};
  const db=env.DB,stateHash=await hashAuthorizationState(state),browserHash=await hashAuthorizationState(browserToken);
  const p=await db.prepare(`SELECT intent_id,accepted_at,expires_at FROM commercial_registration_intents p
   WHERE p.state_hash=? AND p.browser_hash=? AND p.manifest_digest=? AND p.accepted_at<=? AND p.expires_at>?
   AND NOT EXISTS(SELECT 1 FROM oidc_login_state s WHERE s.state_hash=p.state_hash)`).bind(stateHash,browserHash,m.digest,now,now).first();
  if(!p)return {created:false,allowed:false};
  const existing=await db.prepare('SELECT account_id FROM account_identities WHERE issuer=? AND subject=?').bind(identity.issuer,identity.subject).first();
  // Do not auto-link an existing identity, or backfill their consent via this
  // new-account flow. A distinct explicit account acknowledgment is needed.
  if(existing)return {created:false,allowed:false};
  const results=await db.batch([
   db.prepare('INSERT INTO accounts(id,email) VALUES(?,?)').bind(ids.account,identity.email),
   db.prepare('INSERT INTO account_identities(issuer,subject,account_id) VALUES(?,?,?)').bind(identity.issuer,identity.subject,ids.account),
   db.prepare('INSERT INTO workspaces(id,name) VALUES(?,?)').bind(ids.workspace,'My Business'),
   db.prepare("INSERT INTO memberships(workspace_id,account_id,role) VALUES(?,?,'owner')").bind(ids.workspace,ids.account),
   db.prepare(`INSERT INTO commercial_acceptances(intent_id,purpose,account_id,workspace_id,manifest_digest,manifest_json,accepted_at,recorded_at)
   VALUES(?,'registration',?,?,?,?,?,?) RETURNING intent_id,account_id,manifest_digest`).bind(p.intent_id,ids.account,ids.workspace,m.digest,m.json,p.accepted_at,now),
   db.prepare('DELETE FROM commercial_registration_intents WHERE intent_id=? AND state_hash=? AND browser_hash=?').bind(p.intent_id,stateHash,browserHash)
  ]);
  const confirmed=Array.isArray(results)&&results.length===6&&results.slice(0,4).every(r=>r?.success===true&&r.meta?.changes===1)&&
   confirmedBillingWrite(results[4],{intent_id:p.intent_id,account_id:ids.account,manifest_digest:m.digest})&&results[5]?.success===true&&results[5].meta?.changes===1;
  return confirmed?{created:true,allowed:true,accountId:ids.account,workspaceId:ids.workspace}:{created:false,allowed:false};
 }catch{return {created:false,allowed:false};}
}
// The future checkout integration must generate an intentId on the server
// and reuse it as the exact durable checkout attempt ID, before ANY remote
// provider write. A receipt is evidence of disclosure only, not authority
// to charge. The existing rate, owner, tax, reserve, and Stripe gates remain.
export async function recordCheckoutAcceptance({env,request,documentTexts,body,intentId,now}){
 try{
  const m=await context({env,request,documentTexts,kind:'checkout',now});
  if(!m||!post(request,'/api/checkout-live')||!explicit(body,m,'checkout')||!local(intentId))return reject();
  const db=env.DB,account=await authenticatedAccount(db,request,now),hash=await sessionHash(readSessionToken(request));
  if(!account||!hash)return reject();
  const {workspace,plan}=body,amount=launchSubscriptionPrices[plan];
  const r=await db.prepare(`INSERT INTO commercial_acceptances(intent_id,purpose,account_id,workspace_id,manifest_digest,manifest_json,accepted_at,recorded_at,plan_key,amount_minor,currency,cadence)
   SELECT ?,'checkout',?,?,?,?,?,?,?,?, 'USD','month' WHERE EXISTS(SELECT 1 FROM account_sessions s WHERE s.token_hash=? AND s.account_id=? AND s.revoked_at IS NULL AND s.created_at<=? AND s.expires_at>?)
    AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=? AND account_id=? AND role='owner')
   RETURNING intent_id,account_id,workspace_id,manifest_digest`).bind(intentId,account,workspace,m.digest,m.json,now,now,plan,amount,hash,account,now,now,workspace,account).run();
  return confirmedBillingWrite(r,{intent_id:intentId,account_id:account,workspace_id:workspace,manifest_digest:m.digest})?{accepted:true}:reject();
 }catch{return reject();}
}
// Read-only preflight. Recheck after remote reads and before each provider
// POST; caller must also atomically link receipt to the actual reservation
// identifier and preserve existing eligibility/authorization checks.
export async function checkoutAcceptanceCurrent({env,request,documentTexts,intentId,workspace,plan,now}){
 try{
  const m=await context({env,request,documentTexts,kind:'checkout',now});
  if(!m||!post(request,'/api/checkout-live')||!local(intentId)||!local(workspace)||!Object.hasOwn(launchSubscriptionPrices,plan))return false;
  const db=env.DB,account=await authenticatedAccount(db,request,now);
  if(!account)return false;
  const r=await db.prepare(`SELECT 1 AS ok FROM commercial_acceptances c
   WHERE c.intent_id=? AND c.purpose='checkout' AND c.account_id=? AND c.workspace_id=? AND c.manifest_digest=? AND c.manifest_json=?
   AND c.plan_key=? AND c.amount_minor=? AND c.currency='USD' AND c.cadence='month' AND c.accepted_at<=? AND c.accepted_at>?
   AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=c.workspace_id AND account_id=c.account_id AND role='owner')
   AND NOT EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=c.account_id AND kind IN ('permanent','paid_cooldown') AND revoked_at IS NULL AND starts_at<=? AND (ends_at IS NULL OR ends_at>?))`)
   .bind(intentId,account,workspace,m.digest,m.json,plan,launchSubscriptionPrices[plan],now,now-600,now,now).first();
  return r?.ok===1;
 }catch{return false;}
}
export async function purgeExpiredRegistrationIntents(db,now){
 if(!time(now))throw Error('Invalid time');
 return db.prepare('DELETE FROM commercial_registration_intents WHERE expires_at<=?').bind(now).run();
}
