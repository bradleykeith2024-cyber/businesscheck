import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {launchConfiguration} from '../server-preparation/launch-configuration.js';
import {configuredCustomerAIPolicy} from '../server-preparation/customer-ai-policy.js';
import {stagingChecks} from '../functions/api/staging-readiness.js';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const pricing=JSON.parse(read('server-preparation/pricing.json'));
const example=JSON.parse(read('server-preparation/CUSTOMER_AI_POLICY.example.json'));
// This invented cap is for tests only. The example must remain invalid until
// the owner separately approves an actual platform spending estimate.
const approved={...example,platformCeiling:25000000};
const prices=['professional','business','business_plus'].map(k=>({plan:k,amountMinor:pricing.plans[k].priceMinor,providerPriceId:'price_test_'+k}));
const pilot={admissionEnabled:true,allowlistConfigured:true,invitedEmailCount:2,optionalServiceFlags:{customerAI:false,paymentSandbox:false,paymentWebhookReceipt:false}};
const env={CUSTOMER_AI_POLICY:JSON.stringify(approved),CUSTOMER_TEAM_PLAN_REQUIRED:'true',CUSTOMER_TEAM_SEAT_LIMITS:'{"business":5,"business_plus":20}',AI:{run(){throw Error('must not call provider');}},TAVILY_API_KEY:'private_test_search_key'};
test('owner-approved standard prices and allowances are consistent in the public schedule and example policy',()=>{
 assert.equal(pricing.checkoutEnabled,false);assert.equal(pricing.overageCharges,false);assert.equal(pricing.voluntaryTips,true);
 assert.equal(pricing.approvalScope,'launch_preparation');
 assert.deepEqual(pricing.usageLimits.plans,{free:{ai:20,search:3},professional:{ai:200,search:30},business:{ai:500,search:100},business_plus:{ai:1000,search:200}});
 assert.equal(pricing.usageLimits.scope,'workspace');assert.equal(pricing.usageLimits.searchAlsoUsesAIRequest,true);
 assert.equal(pricing.usageLimits.period,'calendar_month_utc');
 assert.equal(pricing.plans.enterprise.priceMinor,null);
 assert.equal(pricing.plans.enterprise.maxUsers,null);
 assert.equal(pricing.usageLimits.enterprise,'custom_quote');
 const html=read('membership-preview.html');
 for(const [key,title,price,seats] of [['free','Free',0,1],['business','Business',19,5],['business_plus','Business Pro',49,20]]){
  const entry=pricing.plans[key],allowance=pricing.usageLimits.plans[key];
  assert.equal(entry.priceMinor,price*100);assert.equal(entry.maxUsers,seats);
  assert.equal(example.plans[key].ai,allowance.ai);assert.equal(example.plans[key].search,allowance.search);
  assert.equal(example.plans[key].costMicros,allowance.ai*example.aiCostMicros+allowance.search*example.searchCostMicros);
  const card=html.split('<h2>'+title+'</h2>')[1].split('</article>')[0];
  assert.ok(card.includes('$'+price+'</strong>'));
  assert.ok(card.includes(allowance.ai.toLocaleString('en-US')+' AI requests'));
  assert.ok(card.includes(allowance.search.toLocaleString('en-US')+' web searches'));
 }
 assert.equal(pricing.plans.professional.legacyOnly,true);
 assert.equal(pricing.plans.enterprise.legacyOnly,true);
 assert.equal(example.plans.professional.ai,pricing.usageLimits.plans.professional.ai);
 assert.equal(example.plans.professional.search,pricing.usageLimits.plans.professional.search);
 assert.doesNotMatch(html,/<h2>Professional<\/h2>|<h2>Enterprise<\/h2>|<h2>Business Plus<\/h2>/);
 assert.equal(configuredCustomerAIPolicy(JSON.stringify(example)),null);
 assert.match(html,/Checkout is not available yet/);
 assert.match(html,/Applicable tax is added separately to paid plans/);
 assert.doesNotMatch(html,/\$29<\/strong>|\$59<\/strong>/);
 assert.match(html,/web searches also use an AI request/);
});
test('complete matching local configuration is true only for diagnostic checks',()=>{
 const checks=launchConfiguration(env,prices,pilot);
 assert.ok(Object.values(checks).every(v=>v===true));
 assert.ok(Object.values(checks).every(v=>typeof v==='boolean'));
 assert.ok(!JSON.stringify(checks).includes('private_test_search_key'));
 assert.ok(!JSON.stringify(checks).includes('price_test_'));
 assert.ok(!Object.hasOwn(checks,'productionReady'));
});
test('sandbox fixtures can remain valid without matching approved commercial pricing',()=>{
 const fixture=[{...prices[0],amountMinor:100}];
 const checks=launchConfiguration(env,fixture,pilot);
 assert.equal(checks.standardTestPricesConfigured,false);
 assert.equal(checks.testPricesMatchLaunchSchedule,false);
 const all=launchConfiguration(env,[{...prices[0],amountMinor:100},...prices.slice(1)],pilot);
 assert.equal(all.standardTestPricesConfigured,true);
 assert.equal(all.testPricesMatchLaunchSchedule,true);
 const noLegacy=launchConfiguration(env,prices.slice(1),pilot);
 assert.equal(noLegacy.standardTestPricesConfigured,true);
 assert.equal(noLegacy.testPricesMatchLaunchSchedule,true);
 const wrongCommercial=launchConfiguration(env,[...prices.slice(0,2),{...prices[2],amountMinor:100}],pilot);
 assert.equal(wrongCommercial.testPricesMatchLaunchSchedule,false);
 for(const incomplete of [[prices[0],prices[1]],[prices[0],prices[2]],[prices[1],prices[1]]])assert.equal(launchConfiguration(env,incomplete,pilot).standardTestPricesConfigured,false);
});
test('missing, malformed, incomplete and mismatched allowance policies stay visibly incomplete',()=>{
 for(const raw of [undefined,'private invalid policy',JSON.stringify(example),JSON.stringify({...approved,plans:{free:approved.plans.free}})]){
  const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:raw},prices,pilot);
  assert.equal(checks.standardAllowancesMatchSchedule,false);
  assert.equal(checks.workspaceBudgetsCoverAllowances,false);
  assert.equal(checks.platformBudgetCoversLargestPlan,false);
 }
 const changed={...approved,plans:{...approved.plans,professional:{...approved.plans.professional,ai:201}}};
 const mismatched=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(changed)},prices,pilot);
 assert.equal(mismatched.standardAllowancesMatchSchedule,false);
 assert.equal(mismatched.workspaceBudgetsCoverAllowances,false);
});
test('cost caps cannot silently undercut counts or overflow the diagnostic arithmetic',()=>{
 for(const p of [
  {...approved,platformCeiling:100},
  {...approved,aiCostMicros:Number.MAX_SAFE_INTEGER-10,searchCostMicros:10}
 ]){
  const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(p)},prices,pilot);
  assert.equal(checks.platformBudgetCoversLargestPlan,false);
  assert.equal(checks.platformBudgetMatchesApprovedCeiling,p.platformCeiling===25000000);
 }
 const high=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify({...approved,platformCeiling:50000000})},prices,pilot);
 assert.equal(high.platformBudgetCoversLargestPlan,true);
 assert.equal(high.platformBudgetMatchesApprovedCeiling,false);
 const tiny={...approved,plans:{...approved.plans,business_plus:{...approved.plans.business_plus,costMicros:1}}};
 const checks=launchConfiguration({...env,CUSTOMER_AI_POLICY:JSON.stringify(tiny)},prices,pilot);
 assert.equal(checks.standardAllowancesMatchSchedule,true);
 assert.equal(checks.workspaceBudgetsCoverAllowances,false);
});
test('pilot and seat flags are independent of billing tests and cannot establish external enrollment',()=>{
 const closed=launchConfiguration({...env,PROTOTYPE_AI_ENABLED:'true',CUSTOMER_TEAM_PLAN_REQUIRED:'false'},prices,{...pilot,invitedEmailCount:0});
 assert.equal(closed.pilotAdmissionConfigured,false);
 assert.equal(closed.pilotOptionalServicesPaused,false);
 assert.equal(closed.teamSeatGateConfigured,false);
 const paused=launchConfiguration(env,prices,{...pilot,optionalServiceFlags:{customerAI:false,paymentWebhookReceipt:true}});
 assert.equal(paused.pilotOptionalServicesPaused,false);
});
test('staging diagnostic combines plan readiness and pilot safety without secrets or provider calls',()=>{
 const policy={enabled:true,currency:'USD',interval:'month',prices:Object.fromEntries(prices.map(p=>[p.plan,{amountMinor:p.amountMinor,providerPriceId:p.providerPriceId}]))};
 const result=stagingChecks({...env,CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["fictional@example.test"]',PAYMENT_SANDBOX_POLICY:JSON.stringify(policy)},'https://businesscheck-staging.pages.dev');
 assert.ok(Object.values(result.launch).every(v=>v===true));
 assert.equal(result.pilot.invitedEmailCount,1);
 assert.ok(!JSON.stringify(result).includes('fictional@example.test'));
 assert.ok(!JSON.stringify(result).includes('price_test_'));
 assert.ok(!JSON.stringify(result).includes('private_test_search_key'));
});

test('no-charge pilot configuration is independent of payment and paid plan configuration',()=>{
 const origin='https://businesscheck-staging.pages.dev';
 const env={
  CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',OIDC_ISSUER:'https://identity.example.test',
  OIDC_AUTHORIZATION_ENDPOINT:'https://identity.example.test/authorize',OIDC_CLIENT_ID:'fixture_client',
  OIDC_CLIENT_SECRET:'fixture_secret',OIDC_REDIRECT_URI:origin+'/api/auth-callback',
  CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["synthetic@example.test"]',
  WORKSPACE_PRIVACY_ENABLED:'true'
 };
 const result=stagingChecks(env,origin);
 assert.deepEqual(result.pilotConfiguration,{
  identitySettingsConfigured:true,invitationOnlyAdmissionConfigured:true,privacyControlsEnabled:true,
  feedbackDisabledOrAdminConfigured:true,optionalServicesPaused:true
 });
 assert.equal(result.checks.paymentSandboxEnabled,false);
 assert.equal(result.checks.stripeTestKey,false);
 assert.equal(result.launch.teamSeatGateConfigured,false);
 assert.equal(result.launch.aiPolicyValid,false);
 assert.ok(!Object.hasOwn(result,'productionReady'));
 for(const secret of ['fixture_secret','fixture_client','synthetic@example.test'])assert.ok(!JSON.stringify(result).includes(secret));
 for(const [key,value,expected] of [
  ['CUSTOMER_AUTH_ENABLED','false','identitySettingsConfigured'],
  ['OIDC_LOGIN_ENABLED','false','identitySettingsConfigured'],
  ['OIDC_ISSUER','http://identity.example.test','identitySettingsConfigured'],
  ['OIDC_AUTHORIZATION_ENDPOINT','not a URL','identitySettingsConfigured'],
  ['OIDC_CLIENT_SECRET','','identitySettingsConfigured'],
  ['OIDC_REDIRECT_URI','https://unreviewed.example.test/api/auth-callback','identitySettingsConfigured'],
  ['CUSTOMER_PILOT_ENABLED','false','invitationOnlyAdmissionConfigured'],
  ['CUSTOMER_PILOT_EMAILS','[]','invitationOnlyAdmissionConfigured'],
  ['CUSTOMER_PILOT_EMAILS','invalid','invitationOnlyAdmissionConfigured'],
  ['WORKSPACE_PRIVACY_ENABLED','false','privacyControlsEnabled'],
  ['PILOT_FEEDBACK_ENABLED','true','feedbackDisabledOrAdminConfigured']
 ]){
  assert.equal(stagingChecks({...env,[key]:value},origin).pilotConfiguration[expected],false,key);
 }
 assert.equal(stagingChecks({...env,PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["fixture_admin"]'},origin).pilotConfiguration.feedbackDisabledOrAdminConfigured,true);
 assert.equal(stagingChecks({...env,PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["invalid account"]'},origin).pilotConfiguration.feedbackDisabledOrAdminConfigured,false);
});
test('each optional AI, sending, booking and payment test flag independently prevents a paused-pilot diagnostic',()=>{
 const flags=['CUSTOMER_AI_ENABLED','PROTOTYPE_AI_ENABLED','WEBSITE_LEADS_ENABLED','WEBSITE_BOOKING_ENABLED','BOOKING_EMAIL_ENABLED','LEAD_EMAIL_ENABLED','PAYMENT_SANDBOX_ENABLED','PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED','PAYMENT_SANDBOX_INSPECTION_ENABLED','PAYMENT_SANDBOX_ADMIN_ENABLED','PAYMENT_SANDBOX_TIPS','PAYMENT_SANDBOX_RECOVERY_ENABLED'];
 const origin='https://businesscheck-staging.pages.dev';
 for(const flag of flags){
  const result=stagingChecks({[flag]:'true'},origin);
  assert.equal(result.pilotConfiguration.optionalServicesPaused,false,flag);
  assert.equal(result.launch.pilotOptionalServicesPaused,false,flag);
 }
 assert.equal(stagingChecks({PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED:'true'},origin).pilotConfiguration.optionalServicesPaused,true);
});
test('readiness dashboard labels pilot configuration as local evidence rather than release approval',()=>{
 const html=read('launch-readiness.html'),js=read('launch-readiness.js');
 assert.match(html,/No-charge pilot configuration/);
 assert.match(html,/does not authorize invitations/);
 assert.match(js,/manual release gates remain pending/);
 assert.match(js,/Pilot configuration evidence unavailable/);
 assert.match(js,/d\.pilotConfiguration/);
});

test('staging readiness describes bounded scheduling configuration without disclosing target identifiers or asserting delivery',()=>{
 const origin='https://businesscheck-staging.pages.dev';
 const d=stagingChecks({AUTOPILOT_STAGING_ENABLED:'true',AUTOPILOT_STAGING_TARGETS:'[{"workspace":"private-fixture-workspace","owner":"private-fixture-owner"}]',CUSTOMER_EXTERNAL_PILOT_ENABLED:'false'},origin);
 assert.deepEqual(d.autopilot,{explicitStageFlag:true,boundedTargetsConfigured:true,externalAdmissionPaused:true,optionalServicesPaused:true});
 assert.doesNotMatch(JSON.stringify(d),/private-fixture/);
 assert.equal(stagingChecks({},origin).autopilot.explicitStageFlag,false);
});
