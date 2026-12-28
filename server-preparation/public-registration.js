import {takeRateSlot} from './rate-limit.js';
export const PUBLIC_ORIGIN='https://businesscheckai.com';
const google='https://accounts.google.com';
// Public admission requires the exact production host, verified Google OIDC,
// privacy controls, a configured rate limit secret, and no staging marker.
// The switch defaults off and does not modify existing controlled sign-in.
export function publicCustomerAccessConfigured(env,request){
 return env.PUBLIC_CUSTOMER_ACCESS_ENABLED==='true'&&env.CUSTOMER_AUTH_ENABLED==='true'&&env.OIDC_LOGIN_ENABLED==='true'&&env.WORKSPACE_PRIVACY_ENABLED==='true'&&env.OIDC_ISSUER===google&&env.OIDC_REDIRECT_URI===PUBLIC_ORIGIN+'/api/auth-callback'&&env.OIDC_AUTHORIZATION_ENDPOINT===google+'/o/oauth2/v2/auth'&&!!env.OIDC_CLIENT_ID&&!!env.OIDC_CLIENT_SECRET&&typeof env.REGISTRATION_RATE_SECRET==='string'&&env.REGISTRATION_RATE_SECRET.length>=32&&!!env.DB&&new URL(request.url).origin===PUBLIC_ORIGIN;
}
export async function publicCustomerAccessAvailable(env,request){
 if(!publicCustomerAccessConfigured(env,request))return false;
 try{
  const marker=await env.DB.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  return marker?.success===true&&Array.isArray(marker.results)&&marker.results.length===0;
 }catch{return false;}
}
export async function publicRegistrationAvailable(env,request){
 return env.PUBLIC_REGISTRATION_ENABLED==='true'&&await publicCustomerAccessAvailable(env,request);
}
export async function verifiedPublicAdmission(identity,env,request,now){
 if(identity?.emailVerified!==true||identity.issuer!==google||typeof identity.subject!=='string'||!identity.subject.trim()||typeof identity.email!=='string'||identity.email.length>254||!/^[^\s@]+@[^\s@]+$/.test(identity.email))return false;
 if(!await publicCustomerAccessAvailable(env,request))return false;
 // The only identity lookup is the verified issuer and subject. Never link by email.
 const existing=await env.DB.prepare('SELECT account_id FROM account_identities WHERE issuer=? AND subject=?').bind(identity.issuer,identity.subject).first();
 if(existing)return true;
 if(env.PUBLIC_REGISTRATION_ENABLED!=='true')return false;
 // Only new provisioning consumes the launch-wide abuse budget; returning
 // verified accounts are allowed to sign in when the budget is exhausted.
 return (await takeRateSlot(env.DB,'public-registration:create',now,86400,500)).allowed;
}
export async function publicLoginRate(env,request,now){
 if(!await publicCustomerAccessAvailable(env,request))return {allowed:true};
 const ip=request.headers.get('CF-Connecting-IP');
 if(!ip||ip.length>64||!/^[0-9a-f.:]+$/i.test(ip))throw Error('Login source unavailable');
 const encoder=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',encoder.encode(env.REGISTRATION_RATE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const digest=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(ip))),b=>b.toString(16).padStart(2,'0')).join('');
 return takeRateSlot(env.DB,'public-registration:login:'+digest,now,600,30);
}
