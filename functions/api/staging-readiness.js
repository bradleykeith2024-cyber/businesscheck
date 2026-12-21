import {sandboxRequestOrigin,sandboxMarkerVerified,sandboxAdminAllowed,sandboxWebhookGateEnabled} from '../../server-preparation/sandbox-access.js';
import {pilotEmailList} from '../../server-preparation/pilot-admission.js';
import {authenticatedAccount} from '../../server-preparation/sessions.js';
import {createStripeSandbox,stripeSandboxPrices} from '../../server-preparation/stripe-sandbox.js';
import {launchConfiguration} from '../../server-preparation/launch-configuration.js';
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
  optionalServiceFlags:{customerAI:env.CUSTOMER_AI_ENABLED==='true',prototypeAI:env.PROTOTYPE_AI_ENABLED==='true',websiteLeads:env.WEBSITE_LEADS_ENABLED==='true',websiteBooking:env.WEBSITE_BOOKING_ENABLED==='true',bookingEmail:env.BOOKING_EMAIL_ENABLED==='true',leadEmail:env.LEAD_EMAIL_ENABLED==='true',paymentSandbox:env.PAYMENT_SANDBOX_ENABLED==='true',paymentWebhookReconciliation:env.PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED==='true',paymentWebhookReceipt:sandboxWebhookGateEnabled(env),paymentInspection:env.PAYMENT_SANDBOX_INSPECTION_ENABLED==='true',paymentAdmin:env.PAYMENT_SANDBOX_ADMIN_ENABLED==='true',paymentTips:env.PAYMENT_SANDBOX_TIPS==='true',recovery:env.PAYMENT_SANDBOX_RECOVERY_ENABLED==='true'}
 };
 const policy=parse(env.PAYMENT_SANDBOX_POLICY);
 const configuredPrices=stripeSandboxPrices(policy)??[];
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
  stripeTestPrices:configuredPrices.length>0,
  stripePortal:typeof env.STRIPE_TEST_PORTAL_CONFIGURATION==='string'&&/^bpc_[A-Za-z0-9_]+$/.test(env.STRIPE_TEST_PORTAL_CONFIGURATION),
 };
 const launch=launchConfiguration(env,configuredPrices,pilot);
 // The initial no-charge pilot is a distinct phase. Stripe credentials and
 // paid AI/team configuration are not prerequisites for this local review.
 // Neither these checks nor the staging marker establish actual isolation.
 const pilotConfiguration={
  identitySettingsConfigured:checks.customerAuthentication&&checks.identityLogin&&checks.identityIssuer&&checks.identityAuthorization&&checks.identityClient&&checks.identityCallback,
  invitationOnlyAdmissionConfigured:launch.pilotAdmissionConfigured,
  privacyControlsEnabled:env.WORKSPACE_PRIVACY_ENABLED==='true',
  feedbackDisabledOrAdminConfigured:!pilot.feedbackEnabled||pilot.feedbackAdminConfigured,
  optionalServicesPaused:launch.pilotOptionalServicesPaused
 };
 return {checks,pilot,pilotConfiguration,launch,configuredTestPlanCount:configuredPrices.length,optional:{tipTestsEnabled:env.PAYMENT_SANDBOX_TIPS==='true',adminTestsEnabled:env.PAYMENT_SANDBOX_ADMIN_ENABLED==='true'}};
}
// Read-only diagnostics. The default never calls providers. The explicitly
// opted-in price inspection can perform only Stripe test-price GETs, subject
// to the same staging administrator restriction and the inspection flag.
// Must work even while the payment enable flag is false.
export async function onRequestGet({request,env}){
 const origin=sandboxRequestOrigin(request,env);
 if(!origin||env.PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED!=='true')return reply({error:'Diagnostics unavailable.'},503);
 try{
  if(!await sandboxMarkerVerified(env.DB,origin))return reply({error:'Diagnostics unavailable.'},503);
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({error:'Unauthorized.'},401);
  if(!sandboxAdminAllowed(env,account))return reply({error:'Forbidden.'},403);
  const local=stagingChecks(env,origin);
  const result={testMode:true,scope:'local_configuration_only',...local,stagingMarkerVerified:true,configurationComplete:Object.values(local.checks).every(Boolean),providerConnectivityVerified:false,productionReady:false};
  if(new URL(request.url).searchParams.get('stripePrices')==='1'){
   if(env.PAYMENT_SANDBOX_INSPECTION_ENABLED!=='true')return reply({error:'Provider inspection unavailable.'},503);
   if(!local.checks.stripeTestKey||!local.checks.stripeTestPrices)return reply({...result,stripePriceReadVerified:false,stripePriceInspection:'invalid_configuration',stripePriceChecks:[]});
   const adapter=createStripeSandbox({secret:env.STRIPE_TEST_SECRET,origin,enabled:true});
   const policy=parse(env.PAYMENT_SANDBOX_POLICY);
   const prices=stripeSandboxPrices(policy);
   const stripePriceChecks=await Promise.all(prices.map(async p=>({plan:p.plan,status:await adapter.inspectSubscriptionPrice(p)})));
   return reply({...result,scope:'local_configuration_and_test_price_read',stripePriceInspection:'complete',stripePriceChecks,stripePriceReadVerified:stripePriceChecks.length>0&&stripePriceChecks.every(p=>p.status==='verified')});
  }
  return reply(result);
 }catch{return reply({error:'Diagnostics unavailable.'},503);}
}
