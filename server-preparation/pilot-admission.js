import {sandboxMarkerVerified,sandboxRequestOrigin,sandboxWebhookGateEnabled} from './sandbox-access.js';
import {isSandboxOrigin} from './stripe-return-url.js';
// Compare only an email verified by the maintained OIDC exchange.
// No email-based account linking or automatic identity trust.
const normalize=v=>typeof v==='string'&&v.length<=254&&/^[^\s@]+@[^\s@]+$/.test(v)?v.toLowerCase():null;
export const EXTERNAL_PILOT_LIMIT=3;
// Existing list is retained for controlled internal testers only.
export function pilotEmailList(env){
 let entries;try{entries=JSON.parse(env.CUSTOMER_PILOT_EMAILS||'[]');}catch{return null;}
 if(!Array.isArray(entries)||entries.length<1||entries.length>100||entries.some(e=>!normalize(e)))return null;
 return [...new Set(entries.map(normalize))];
}
export function externalPilotEmailList(env){
 let entries;try{entries=JSON.parse(env.CUSTOMER_EXTERNAL_PILOT_EMAILS??'[]');}catch{return null;}
 const internal=pilotEmailList(env);
 if(!internal||!Array.isArray(entries)||entries.length>EXTERNAL_PILOT_LIMIT||entries.some(e=>!normalize(e)))return null;
 const emails=entries.map(normalize);
 // Reject duplicate or overlapping classes rather than silently widening scope.
 if(new Set(emails).size!==emails.length||emails.some(e=>internal.includes(e)))return null;
 return emails;
}
export function pilotFeedbackAdminConfigured(env){
 let entries;try{entries=JSON.parse(env.PILOT_FEEDBACK_ADMIN_ACCOUNTS);}catch{return false;}
 return Array.isArray(entries)&&entries.length>0&&entries.every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v));
}
export function pilotOptionalServiceFlags(env){
 return {customerAI:env.CUSTOMER_AI_ENABLED==='true',prototypeAI:env.PROTOTYPE_AI_ENABLED==='true',websiteLeads:env.WEBSITE_LEADS_ENABLED==='true',websiteBooking:env.WEBSITE_BOOKING_ENABLED==='true',bookingEmail:env.BOOKING_EMAIL_ENABLED==='true',leadEmail:env.LEAD_EMAIL_ENABLED==='true',paymentSandbox:env.PAYMENT_SANDBOX_ENABLED==='true',paymentWebhookReconciliation:env.PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED==='true',paymentWebhookReceipt:sandboxWebhookGateEnabled(env),paymentInspection:env.PAYMENT_SANDBOX_INSPECTION_ENABLED==='true',paymentAdmin:env.PAYMENT_SANDBOX_ADMIN_ENABLED==='true',paymentTips:env.PAYMENT_SANDBOX_TIPS==='true',recovery:env.PAYMENT_SANDBOX_RECOVERY_ENABLED==='true'};
}
export function externalPilotConfiguration(env,origin){
 const emails=externalPilotEmailList(env);
 const enabled=env.CUSTOMER_EXTERNAL_PILOT_ENABLED==='true';
 const stagingOriginConfigured=isSandboxOrigin(origin)&&env.PAYMENT_SANDBOX_ORIGIN===origin&&env.OIDC_REDIRECT_URI===origin+'/api/auth-callback';
 const identityEnabled=env.CUSTOMER_PILOT_ENABLED==='true'&&env.CUSTOMER_AUTH_ENABLED==='true'&&env.OIDC_LOGIN_ENABLED==='true';
 const privacyControlsEnabled=env.WORKSPACE_PRIVACY_ENABLED==='true';
 const feedbackSafe=env.PILOT_FEEDBACK_ENABLED!=='true'||pilotFeedbackAdminConfigured(env);
 const optionalServicesPaused=Object.values(pilotOptionalServiceFlags(env)).every(v=>v===false);
 const allowlistConfigured=!!emails?.length;
 return {enabled,allowlistValid:emails!==null,allowlistConfigured,invitedEmailCount:emails?.length??0,limit:EXTERNAL_PILOT_LIMIT,stagingOriginConfigured,identityEnabled,privacyControlsEnabled,feedbackSafe,optionalServicesPaused,admissionConfigured:enabled&&allowlistConfigured&&stagingOriginConfigured&&identityEnabled&&privacyControlsEnabled&&feedbackSafe&&optionalServicesPaused};
}
export function pilotAllowsIdentity(identity,env){
 if(env.CUSTOMER_PILOT_ENABLED!=='true'||identity?.emailVerified!==true)return false;
 const email=normalize(identity.email);if(!email)return false;
 return pilotEmailList(env)?.includes(email)===true;
}
// This check runs after verified OIDC exchange, before provisioning a session.
// Adding an external inviter never opens the public registration path. Existing
// internal sign-in retains its previous behavior. Only the external path needs
// the explicit opt-in, local gates and the isolated staging database marker.
export async function verifiedPilotAdmission(identity,env,request){
 if(pilotAllowsIdentity(identity,env))return true;
 if(identity?.emailVerified!==true)return false;
 const email=normalize(identity.email);if(!email)return false;
 const origin=sandboxRequestOrigin(request,env);
 // An already verified Google identity can be admitted only for the two
 // exact operator-approved staging tax fixtures. Never provision via this
 // narrow acceptance path or replace the encrypted internal pilot list.
 if(origin&&env.CUSTOMER_STAGING_ACCEPTANCE_ENABLED==='true'&&env.CUSTOMER_PILOT_ENABLED==='true'&&
    env.OIDC_LOGIN_ENABLED==='true'&&env.OIDC_REDIRECT_URI===origin+'/api/auth-callback'&&
    new URL(request.url).pathname==='/api/auth-callback'&&env.WORKSPACE_PRIVACY_ENABLED==='true'&&
    env.CUSTOMER_EXTERNAL_PILOT_ENABLED!=='true'&&env.PAYMENT_SANDBOX_TAX_MODE==='stripe_automatic_exclusive'&&
    identity.issuer==='https://accounts.google.com'&&typeof identity.subject==='string'&&identity.subject.length>0&&identity.subject.length<=512&&
    await sandboxMarkerVerified(env.DB,origin)){
  let pairs;try{pairs=JSON.parse(env.PAYMENT_SANDBOX_TAX_TEST_PAIRS??'[]');}catch{pairs=null;}
  const localId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
  if(Array.isArray(pairs)&&pairs.length===2&&pairs.every(p=>p&&typeof p==='object'&&Object.keys(p).length===2&&localId(p.account)&&localId(p.workspace))&&pairs[0].account===pairs[1].account&&pairs[0].workspace!==pairs[1].workspace){
   const existing=await env.DB.prepare('SELECT a.id AS account_id,a.email FROM account_identities i JOIN accounts a ON a.id=i.account_id WHERE i.issuer=? AND i.subject=?').bind(identity.issuer,identity.subject).first();
   if(existing?.account_id===pairs[0].account&&normalize(existing.email)===email){
    const owned=await env.DB.prepare("SELECT COUNT(*) AS n FROM memberships WHERE account_id=? AND role='owner' AND workspace_id IN (?,?)").bind(existing.account_id,pairs[0].workspace,pairs[1].workspace).first();
    if(owned?.n===2)return true;
   }
  }
 }
 if(!origin||!externalPilotConfiguration(env,origin).admissionConfigured||!externalPilotEmailList(env)?.includes(email))return false;
 return sandboxMarkerVerified(env.DB,origin);
}
