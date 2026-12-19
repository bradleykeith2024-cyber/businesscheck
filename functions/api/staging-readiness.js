import {pilotEmailList} from '../../server-preparation/pilot-admission.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {checkoutPlans,checkoutPrice} from '../../server-preparation/checkout-gate.js';
import {createStripeSandbox} from '../../server-preparation/stripe-sandbox.js';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
const present=v=>typeof v==='string'&&v.trim().length>0;
const https=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}};
const parse=v=>{try{return JSON.parse(v);}catch{return null;}};
export function stagingChecks(env,origin){
 const pilotEmails=pilotEmailList(env);
 const pilot={
  admissionEnabled:env.CUSTOMER_PILOT_ENABLED==='true',
  allowlistConfigured:pilotEmails!==null,
  invitedEmailCount:pilotEmails?.length??0,
  feedbackEnabled:env.PILOT_FEEDBACK_ENABLED==='true',
  feedbackAdminConfigured:(()=>{const a=parse(env.PILOT_FEEDBACK_ADMIN_ACCOUNTS);return Array.isArray(a)&&a.length>0&&a.every(v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v));})(),
  optionalServiceFlags:{customerAI:env.CUSTOMER_AI_ENABLED==='true',websiteLeads:env.WEBSITE_LEADS_ENABLED==='true',websiteBooking:env.WEBSITE_BOOKING_ENABLED==='true',bookingEmail:env.BOOKING_EMAIL_ENABLED==='true',leadEmail:env.LEAD_EMAIL_ENABLED==='true',paymentSandbox:env.PAYMENT_SANDBOX_ENABLED==='true',recovery:env.PAYMENT_SANDBOX_RECOVERY_ENABLED==='true'}
 };
 const policy=parse(env.PAYMENT_SANDBOX_POLICY);
 const prices=checkoutPlans.map(plan=>checkoutPrice(policy,plan));
 const configuredPrices=prices.filter(p=>p&&/^price_[A-Za-z0-9_]+$/.test(p.providerPriceId)&&!p.providerPriceId.includes('REPLACE'));
 const checks={
  customerAuthentication:env.CUSTOMER_AUTH_ENABLED==='true',
  identityLogin:env.OIDC_LOGIN_ENABLED==='true',
  identityIssuer:https(env.OIDC_ISSUER),
  identityAuthorization:https(env.OIDC_AUTHORIZATION_ENDPOINT),
  identityClient:present(env.OIDC_CLIENT_ID)&&present(env.OIDC_CLIENT_SECRET),
  identityCallback:env.OIDC_REDIRECT_URI===origin+'/api/auth-callback',
  paymentSandboxEnabled:env.PAYMENT_SANDBOX_ENABLED==='true',
  stripeTestKey:typeof env.STRIPE_TEST_SECRET==='string'&&/^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_SECRET),
  stripeWebhookSecret:typeof env.STRIPE_TEST_WEBHOOK_SECRET==='string'&&/^whsec_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_WEBHOOK_SECRET),
  stripeTestPrices:configuredPrices.length>0&&new Set(configuredPrices.map(p=>p.providerPriceId)).size===configuredPrices.length,
  stripePortal:typeof env.STRIPE_TEST_PORTAL_CONFIGURATION==='string'&&/^bpc_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_PORTAL_CONFIGURATION),
 };
 return {checks,pilot,configuredTestPlanCount:configuredPrices.length,optional:{tipTestsEnabled:env.PAYMENT_SANDBOX_TIPS==='true',adminTestsEnabled:env.PAYMENT_SANDBOX_ADMIN_ENABLED==='true'}};
}
// Read-only diagnostics. The default never calls providers. The explicitly
// opted-in price inspection can perform only Stripe test-price GETs, subject
// to the same staging administrator restriction and the inspection flag.
// Must work even while the payment enable flag is false.
export async function onRequestGet({request,env}){
 const origin=new URL(request.url).origin;
 if(!env.DB||env.PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED!=='true'||origin!==env.PAYMENT_SANDBOX_ORIGIN||origin==='https://businesscheck.pages.dev'||!/^https:\/\/[a-z0-9-]+\.pages\.dev$/.test(origin))return reply({error:'Diagnostics unavailable.'},503);
 try{
  const marker=await env.DB.prepare("SELECT origin FROM payment_sandbox_environment WHERE id=1 AND purpose='isolated_test_only'").bind().first();
  if(marker?.origin!==origin)return reply({error:'Diagnostics unavailable.'},503);
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  const admins=parse(env.PAYMENT_SANDBOX_ADMIN_ACCOUNTS);
  if(!Array.isArray(admins)||!admins.every(a=>typeof a==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(a))||!admins.includes(account))return reply({error:'Forbidden.'},403);
  const local=stagingChecks(env,origin);
  const result={testMode:true,scope:'local_configuration_only',...local,stagingMarkerVerified:true,configurationComplete:Object.values(local.checks).every(Boolean),providerConnectivityVerified:false,productionReady:false};
  if(new URL(request.url).searchParams.get('stripePrices')==='1'){
   if(env.PAYMENT_SANDBOX_INSPECTION_ENABLED!=='true')return reply({error:'Provider inspection unavailable.'},503);
   if(!local.checks.stripeTestKey||!local.checks.stripeTestPrices)return reply({...result,stripePriceReadVerified:false,stripePriceInspection:'invalid_configuration',stripePriceChecks:[]});
   const adapter=createStripeSandbox({secret:env.STRIPE_TEST_SECRET,origin,enabled:true});
   const policy=parse(env.PAYMENT_SANDBOX_POLICY);
   const prices=checkoutPlans.map(plan=>checkoutPrice(policy,plan)).filter(Boolean);
   const stripePriceChecks=await Promise.all(prices.map(async p=>({plan:p.plan,status:await adapter.inspectSubscriptionPrice(p)})));
   return reply({...result,scope:'local_configuration_and_test_price_read',stripePriceInspection:'complete',stripePriceChecks,stripePriceReadVerified:stripePriceChecks.length>0&&stripePriceChecks.every(p=>p.status==='verified')});
  }
  return reply(result);
 }catch{return reply({error:'Diagnostics unavailable.'},503);}
}
