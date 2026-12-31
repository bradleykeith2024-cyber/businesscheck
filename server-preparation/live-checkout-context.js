import {PUBLIC_ORIGIN,publicCustomerAccessAvailable} from './public-registration.js';
import {verifiedLivePricePolicy} from './stripe-live-preflight.js';
import {liveWebhookConfig} from './stripe-live-payment-reconciliation.js';
import {livePortalConfigured} from './stripe-live-portal.js';
import {liveOwnedCustomer,validBillingId} from './live-billing-access.js';
import {authorizeCheckout} from './checkout-gate.js';
import {liveRefundAdmin} from './live-refund-execution.js';
import {inspectKyTaxAdmissionReview} from './ky-tax-admission-review.js';
import {taxSandboxSchema} from './stripe-tax-sandbox-routing.js';
import {configuredTeamSeatLimits} from './seat-limits.js';
import {liveKyRefundReleaseSchema} from './stripe-live-ky-refund-release.js';

const kyOperatorFlags=['LIVE_KY_OPERATOR_API_ENABLED','LIVE_KY_RENEWAL_REHEARSAL_ENABLED','LIVE_KY_RENEWAL_EXECUTION_ENABLED','LIVE_KY_REFUND_EXECUTION_ENABLED','LIVE_KY_REFUND_RELEASE_READY','LIVE_TAX_REFUND_COMPLETION_ENABLED','LIVE_TAX_REFUND_OBSERVATION_ENABLED','LIVE_TAX_REFUND_RECONCILIATION_ENABLED','LIVE_KY_RELEASE_MONITOR_ENABLED','LIVE_KY_HOLD_MONITOR_ENABLED'];
function kyOperatorsReady(env){
 try{
  const read=k=>{const a=JSON.parse(env[k]??'null');return Array.isArray(a)&&a.length>=1&&a.length<=10&&a.every(validBillingId)&&new Set(a).size===a.length?a:null;};
  const master=read('LIVE_KY_OPERATOR_API_ACCOUNTS');
  return !!master&&kyOperatorFlags.every(k=>env[k]==='true')&&['LIVE_KY_RENEWAL_OPERATOR_ACCOUNTS','LIVE_KY_REFUND_EXECUTION_OPERATORS','LIVE_TAX_REFUND_OPERATOR_ACCOUNTS','LIVE_KY_MONITOR_OPERATOR_ACCOUNTS'].every(k=>read(k)?.some(a=>master.includes(a)));
 }catch{return false;}
}

// New charges require the wider release to be ready, not merely a valid price.
// Refund execution and actual reserve verification are separate owner-approved
// operational gates, intentionally not implied by code deployment.
export async function liveCheckoutContext(env,request,{taxMode='reviewed_no_collection',now=Math.floor(Date.now()/1000)}={}){
 if(!['reviewed_no_collection','stripe_automatic_exclusive'].includes(taxMode)||env.LIVE_TAX_ADMISSION_SCOPE==='kentucky_only'&&taxMode!=='stripe_automatic_exclusive')return null;
 // KY-specific commercial release requires separately reviewed operational
 // paths, not just a successful catalog read or a provider sandbox payment.
 if(taxMode==='stripe_automatic_exclusive'&&(env.LIVE_TAX_ADMISSION_SCOPE!=='kentucky_only'||env.LIVE_TAX_KY_PREPARATION_ENABLED!=='true'||!inspectKyTaxAdmissionReview(env.LIVE_KY_TAX_REVIEW,now).reviewComplete||
  env.LIVE_KY_CHECKOUT_ENABLED!=='true'||env.LIVE_KY_RENEWAL_HOLD_ENABLED!=='true'||
  env.LIVE_KY_INITIAL_HOLD_RECOVERY_READY!=='true'||env.LIVE_KY_RENEWAL_RELEASE_READY!=='true'||
  env.LIVE_KY_TAX_REFUND_READY!=='true'||env.LIVE_KY_RELEASE_MONITOR_READY!=='true'||!kyOperatorsReady(env)||
  env.LIVE_TAX_RECONCILIATION_ENABLED!=='true'||env.LIVE_TAX_TERMINAL_RECONCILIATION_ENABLED!=='true'||
  env.LIVE_TAX_LIFECYCLE_RECONCILIATION_ENABLED!=='true'||! /^[a-f0-9]{64}$/.test(env.LIVE_KY_ADDRESS_DIGEST_KEY??'')))return null;
 if(new URL(request.url).origin!==PUBLIC_ORIGIN||env.LIVE_CHECKOUT_ENABLED!=='true'||env.LIVE_BILLING_PREFLIGHT_ENABLED!=='true'||
  env.LIVE_REFUND_RESERVE_VERIFIED!=='true'||env.LIVE_REFUND_EXECUTION_READY!=='true'||env.LIVE_REFUND_EXECUTION_ENABLED!=='true'||env.LIVE_REFUND_ADMIN_ENABLED!=='true'||env.LIVE_REFUND_REQUESTS_ENABLED!=='true'||
  env.LIVE_TAX_MODE!==taxMode||env.PAYMENT_SANDBOX_ENABLED==='true'||!livePortalConfigured(env)||
  env.CUSTOMER_TEAM_PLAN_REQUIRED!=='true')return null;
 let admins;try{admins=JSON.parse(env.LIVE_REFUND_ADMIN_ACCOUNTS??'null');}catch{return null;}
 if(!Array.isArray(admins)||!admins.length||!admins.every(account=>liveRefundAdmin(env,account)))return null;
 const seats=configuredTeamSeatLimits(env.CUSTOMER_TEAM_SEAT_LIMITS);
 if(seats?.business!==5||seats.business_plus!==20)return null;
 const prices=verifiedLivePricePolicy(env.LIVE_SUBSCRIPTION_POLICY);
 if(!prices||!await publicCustomerAccessAvailable(env,request))return null;
 const webhook=await liveWebhookConfig(request,env);
 if(!webhook)return null;
 for(const query of [
  'SELECT id FROM checkout_attempts LIMIT 0',
  'SELECT attempt_id FROM initial_subscription_activations LIMIT 0',
  'SELECT payment_id FROM subscription_renewals LIMIT 0',
  'SELECT event_id FROM live_payment_risk_observations LIMIT 0',
  'SELECT payment_id FROM live_payment_settlement_observations LIMIT 0',
  'SELECT review_id FROM customer_refund_requests LIMIT 0',
  'SELECT review_id FROM satisfaction_refund_completions LIMIT 0',
  'SELECT review_id FROM live_refund_execution_attempts LIMIT 0'
 ]){
  const result=await webhook.db.prepare(query).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length!==0)return null;
 }
 if(taxMode==='stripe_automatic_exclusive'){
  if(await taxSandboxSchema(webhook.db)!=='installed')return null;
  const marker=await webhook.db.prepare('SELECT id FROM payment_sandbox_environment LIMIT 1').all();
  if(marker?.success!==true||!Array.isArray(marker.results)||marker.results.length!==0)return null;
  const schema=await webhook.db.prepare(`SELECT (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('live_ky_customer_provisions','live_ky_checkout_admissions')) AS tables,
  (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('live_ky_customer_provision_guard','live_ky_customer_provision_transition','live_ky_customer_provision_no_delete','live_ky_checkout_admission_guard','live_ky_checkout_admission_immutable','live_ky_checkout_admission_no_delete','live_ky_tax_payment_requires_admission')) AS triggers`).first();
  if(schema?.tables!==2||schema.triggers!==7)return null;
  const renewalSchema=await webhook.db.prepare(`SELECT
   (SELECT count(*) FROM sqlite_master WHERE type='table' AND name='live_ky_renewal_releases') AS tables,
   (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('live_ky_renewal_release_insert_guard','live_ky_renewal_release_update_guard','live_ky_renewal_release_no_delete')) AS triggers`).first();
  if(renewalSchema?.tables!==1||renewalSchema.triggers!==3||!await liveKyRefundReleaseSchema(webhook.db))return null;
 }
 return {db:webhook.db,seats,taxMode,policy:{enabled:true,currency:'USD',interval:'month',prices:Object.fromEntries(prices.map(p=>[p.plan,p]))}};
}

export async function eligibleLiveCheckout(cfg,{account,workspace,plan,now}){
 if(!validBillingId(account)||!validBillingId(workspace)||!['business','business_plus'].includes(plan))return null;
 const gate=await authorizeCheckout(cfg.db,{account,workspace,plan,policy:cfg.policy,now});
 if(!gate.allowed)return null;
 // Do not pass a historical/unknown provider customer into a new live session
 // unless the existing customer is proven to be owned by this workspace.
 if(gate.providerCustomerId!=null&&await liveOwnedCustomer(cfg.db,{account,workspace,now})!==gate.providerCustomerId)return null;
 const members=await cfg.db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE workspace_id=?').bind(workspace).first();
 const invites=await cfg.db.prepare('SELECT COUNT(*) AS n FROM team_invitations WHERE workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?').bind(workspace,now).first();
 if(!Number.isSafeInteger(members?.n)||members.n<1||!Number.isSafeInteger(invites?.n)||invites.n<0||members.n>cfg.seats[plan]-invites.n)return null;
 return gate;
}

 // A read-only hint for the owner UI. An unresolved checkout is not a
 // retry invitation; only the durable reconciliation process can clear it.
export async function availableLiveCheckoutPlans(cfg,{account,workspace,now}){
 const pending=await cfg.db.prepare("SELECT id FROM checkout_attempts WHERE workspace_id=? AND state IN ('creating','open','uncertain') LIMIT 1").bind(workspace).first();
 if(pending)return [];
 if(cfg.taxMode==='stripe_automatic_exclusive'){
  const provision=await cfg.db.prepare('SELECT state,account_id FROM live_ky_customer_provisions WHERE workspace_id=?').bind(workspace).first();
  if(provision&&(provision.state!=='ready'||provision.account_id!==account))return [];
 }
 const choices=[];
 for(const plan of ['business','business_plus']){
  const eligible=await eligibleLiveCheckout(cfg,{account,workspace,plan,now});
  if(eligible&&(cfg.taxMode!=='stripe_automatic_exclusive'||eligible.providerCustomerId==null))choices.push({plan,amountMinor:eligible.price.amountMinor,currency:'USD',interval:'month',seats:cfg.seats[plan]});
 }
 return choices;
}
