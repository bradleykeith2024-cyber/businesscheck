import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const checkLabels={customerAuthentication:'Customer authentication flag',identityLogin:'Identity login flag',identityIssuer:'HTTPS issuer',identityAuthorization:'HTTPS authorization endpoint',identityClient:'Identity client settings',identityCallback:'Exact callback URL',paymentSandboxEnabled:'Payment sandbox flag',stripeTestKey:'Test key format',stripeWebhookSecret:'Webhook secret format',stripeTestPrices:'Test prices configured',stripePortal:'Test portal configuration'};
const pilotLabels={admissionEnabled:'Pilot admission enabled',allowlistConfigured:'Valid internal test allowlist',invitedEmailCount:'Internal test email count',feedbackEnabled:'Feedback enabled',feedbackAdminConfigured:'Feedback administrator list configured'};
const externalLabels={enabled:'External admission flag',allowlistValid:'Valid separate external list',invitedEmailCount:'Configured external email count',limit:'Maximum external pilot emails',stagingOriginConfigured:'Exact isolated staging origin configured',identityEnabled:'Identity and invitation flags enabled',privacyControlsEnabled:'Privacy controls enabled',feedbackSafe:'Feedback configuration safe',optionalServicesPaused:'Optional services paused',autopilotPaused:'Isolated scheduled reviews paused',diagnosticsPaused:'Administrator diagnostics paused',admissionConfigured:'External admission settings configured'};
const launchLabels={standardTestPricesConfigured:'All three standard paid test prices configured',testPricesMatchLaunchSchedule:'Test amounts match approved launch schedule',aiPolicyValid:'Valid server AI policy',standardAllowancesMatchSchedule:'Standard plan allowances match approved schedule',workspaceBudgetsCoverAllowances:'Workspace budgets cover configured counts',platformBudgetCoversLargestPlan:'Global estimate covers one full standard plan',platformBudgetMatchesApprovedCeiling:'Global estimate matches approved $25 initial ceiling',aiBindingConfigured:'AI binding present',searchKeyConfigured:'Search credential present',teamSeatGateConfigured:'Team seat gate matches approved limits',pilotAdmissionConfigured:'Private pilot admission configured',pilotOptionalServicesPaused:'Optional services paused for no-charge pilot'};
const pilotConfigLabels={identitySettingsConfigured:'Identity settings configured',invitationOnlyAdmissionConfigured:'Invitation-only admission configured',privacyControlsEnabled:'Privacy controls enabled',feedbackDisabledOrAdminConfigured:'Feedback disabled or administrator list configured',optionalServicesPaused:'Optional services paused'};
const autopilotLabels={explicitStageFlag:'Explicit staging worker flag',boundedTargetsConfigured:'Valid bounded workspace/owner configuration',externalAdmissionPaused:'External admission paused',optionalServicesPaused:'Optional services paused'};
const flagLabels={customerAI:'Customer AI',prototypeAI:'Prototype AI',websiteLeads:'Website leads',websiteBooking:'Website booking',bookingEmail:'Booking email',leadEmail:'Lead email',paymentSandbox:'Payment sandbox',paymentWebhookReconciliation:'Webhook reconciliation while checkout is paused',paymentWebhookReceipt:'Signed webhook receipt configured',paymentInspection:'Test payment provider inspection',paymentAdmin:'Test payment administrator operations',paymentTips:'Test tips',refundReserve:'Refund reserve preview',recovery:'Manual checkout recovery'};
function renderRows(id,labels,data,flag=false){
 const root=$(id);root.replaceChildren();
 for(const [key,label] of Object.entries(labels)){
  const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd'),v=data[key];
  dt.textContent=label;dd.textContent=typeof v==='boolean'?(v?(flag?'Enabled':'Set / valid'):(flag?'Disabled':'Not set / invalid')):Number.isSafeInteger(v)?String(v):'Unknown';row.append(dt,dd);root.append(row);
 }
}
let busy=false;
async function refresh(){
 if(busy)return;busy=true;$('refresh').disabled=true;$('dashboard').hidden=true;$('status').textContent='Reading staging configuration…';
 try{
  const d=await customerRequest('staging-readiness');
  if(d.testMode!==true||d.scope!=='local_configuration_only'||d.stagingMarkerVerified!==true||d.providerConnectivityVerified!==false||d.productionReady!==false||!d.checks||!d.pilot?.optionalServiceFlags||!d.launch)throw Error('Unexpected diagnostic response');
  renderRows('pilot',pilotLabels,d.pilot);
  renderRows('external-pilot',externalLabels,d.externalPilot||{});
  const pilotConfig=d.pilotConfiguration;
  renderRows('pilot-config',pilotConfigLabels,pilotConfig||{});
  $('pilot-config-status').textContent=!pilotConfig||!Object.keys(pilotConfigLabels).every(k=>typeof pilotConfig[k]==='boolean')?'Pilot configuration evidence unavailable.':Object.keys(pilotConfigLabels).every(k=>pilotConfig[k]===true)?'Local pilot settings pass; manual release gates remain pending.':'Local pilot settings need attention.';
renderRows('payments',checkLabels,d.checks);renderRows('commercial',launchLabels,d.launch);renderRows('flags',flagLabels,d.pilot.optionalServiceFlags,true);renderRows('autopilot-config',autopilotLabels,d.autopilot||{});
  $('status').textContent='Authorized staging configuration loaded. Provider connectivity remains unverified.';
  $('dashboard').hidden=false;
 }catch(e){$('status').textContent=e.status===401?'Sign in with an authorized staging administrator account.':e.status===403?'Administrator access required.':'Staging diagnostics are unavailable or disabled.';}
 finally{busy=false;$('refresh').disabled=false;}
}
$('refresh').addEventListener('click',refresh);refresh();
