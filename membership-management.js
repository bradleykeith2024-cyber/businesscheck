import {customerWorkspaces,customerRequest} from './customer-api.js';
const byId=id=>document.getElementById(id);
const select=byId('workspace'),refresh=byId('refresh'),details=byId('details'),status=byId('status');
const planNames={free:'Free',professional:'Professional',business:'Business',business_plus:'Business Pro',enterprise:'Enterprise'};
const statusNames={active:'Active',free:'Free',cancelled:'Cancelled',past_due:'Payment past due',review_required:'Review required'};
const count=value=>Number.isSafeInteger(value)&&value>=0?value.toLocaleString():null;
let generation=0,billingBusy=false,portalAvailable=false,checkoutChoices=[],checkoutBusy=false,checkoutAddressRequired=false;
function usage(name,used,limit,remaining){
 const u=count(used),l=count(limit),bar=byId(name+'-progress');
 byId(name+'-usage').textContent=u===null?'Unavailable':l===null?u+' used · allowance unavailable':u+' of '+l+' used'+(count(remaining)===null?'':' · '+count(remaining)+' remaining');
 bar.hidden=!(u!==null&&l!==null&&limit>0);
 if(!bar.hidden){bar.max=limit;bar.value=Math.min(used,limit);}
}
function render(data){
 byId('plan').textContent=Object.hasOwn(planNames,data.plan)?planNames[data.plan]:'Unavailable';
 byId('billing-status').textContent=Object.hasOwn(statusNames,data.billingStatus)?statusNames[data.billingStatus]:'Unavailable';
 byId('paid-through').textContent=Number.isSafeInteger(data.paidThrough)&&data.paidThrough>0?new Date(data.paidThrough*1000).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'})+' (UTC)':'Not applicable';
 const capacity=data.teamCapacity??{},active=count(data.teamSeats),pending=count(capacity.pending),limit=count(capacity.limit),remaining=count(capacity.remaining);
 byId('seats').textContent=active===null?'Unavailable':limit===null?active:active+' of '+limit;
 byId('pending-seats').textContent=pending??'Unavailable';
 byId('remaining-seats').textContent=remaining??'Unavailable';
 const teamMessages={not_enforced:'Seat limits are not currently enforced.',unconfigured:'Team capacity is not configured; new invitations are unavailable.',plan_not_eligible:'Your current plan is not eligible for new team invitations.',limited:'Pending invitations reserve seats until accepted, cancelled or expired.'};
 byId('seat-note').textContent=Object.hasOwn(teamMessages,capacity.state)?teamMessages[capacity.state]:'Team capacity information is unavailable.';
 if(capacity.state==='limited'&&Number.isSafeInteger(capacity.remaining)&&capacity.remaining===0)byId('seat-note').textContent+=' No additional seats are available.';
 byId('restriction').hidden=data.paidRestricted!==true;
 byId('period').textContent=/^\d{4}-(0[1-9]|1[0-2])$/.test(data.period)?'Usage period: '+data.period+' (UTC)':'Usage period unavailable';
 usage('ai',data.usage?.ai,data.allowances?.ai,data.remaining?.ai);
 usage('search',data.usage?.search,data.allowances?.search,data.remaining?.search);
 const date=Number.isSafeInteger(data.usageResetAt)&&data.usageResetAt>0?new Date(data.usageResetAt*1000):null;
 byId('usage-reset').textContent=date&&!Number.isNaN(date.valueOf())?'Next usage period: '+date.toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'})+' (UTC)':'Usage reset date unavailable.';
 renderCheckout(data);
 portalAvailable=data.portalAvailable===true;
 byId('manage-billing').disabled=!portalAvailable||billingBusy;
 byId('billing-note').textContent=portalAvailable?'Manage payment methods, view invoices, or cancel your subscription in Stripe’s secure portal.':'Subscription management is not currently available for this business.';
 byId('refund-panel').hidden=data.refundAvailable!==true;
 byId('ai-status').textContent=data.aiServiceEnabled===false?'Customer AI is currently disabled.':data.aiServiceEnabled===true?'AI is enabled by configuration; other limits and service availability still apply.':'AI service status unavailable.';
}
function errorMessage(error){
 if(error?.status===401)return 'Sign in to BusinessCheck to view your membership.';
 if(error?.status===404)return 'This business is not available to your account.';
 return 'Membership information is currently unavailable. Please try again.';
}
async function load(){
 const current=++generation,workspace=select.value;
 details.hidden=true;status.textContent='Loading membership…';refresh.disabled=true;byId('billing-feedback').textContent='';byId('refund-feedback').textContent='';byId('refund-purchases').replaceChildren();portalAvailable=false;checkoutChoices=[];renderCheckout({});
 try{
  const data=await customerRequest('membership?'+new URLSearchParams({workspace}));
  if(current!==generation)return;
  render(data);details.hidden=false;updateCheckoutButton();status.textContent='Membership information updated.';
  if(data.refundAvailable===true)await loadRefunds(workspace,current);
 }catch(error){if(current===generation)status.textContent=errorMessage(error);}
 finally{if(current===generation)refresh.disabled=false;}
}
async function start(){
 try{
  const data=await customerWorkspaces();
  const owners=Array.isArray(data.workspaces)?data.workspaces.filter(w=>w.role==='owner'&&typeof w.id==='string'):[];
  select.replaceChildren();
  if(!owners.length){status.textContent='No owned businesses are available. Membership details are restricted to business owners.';return;}
  for(const w of owners){const option=document.createElement('option');option.value=w.id;option.textContent=typeof w.name==='string'?w.name:'Business';select.append(option);}
  select.disabled=false;await load();
 }catch(error){status.textContent=errorMessage(error);}
}
function portalUrl(value){
 if(typeof value!=='string')throw Error('Invalid billing destination');
 const u=new URL(value),legacy=/^\/p\/session\/[A-Za-z0-9_-]{1,512}$/.test(u.pathname)&&!u.search,current=u.pathname==='/p/session'&&/^\?secret=[A-Za-z0-9_-]{1,512}$/.test(u.search);
 if(u.origin!=='https://billing.stripe.com'||u.username||u.password||u.hash||!(legacy||current))throw Error('Invalid billing destination');
 return u.href;
}
async function openPortal(){
 if(!portalAvailable||billingBusy||details.hidden)return;
 const current=generation,workspace=select.value;
 billingBusy=true;byId('manage-billing').disabled=true;byId('billing-feedback').textContent='Opening secure billing portal…';
 try{
  const data=await customerRequest('billing-portal-live',{method:'POST',body:{workspace}});
  if(current!==generation||workspace!==select.value)return;
  location.assign(portalUrl(data.url));
 }catch{if(current===generation)byId('billing-feedback').textContent='Billing portal unavailable. Please try again or contact support.';}
 finally{billingBusy=false;byId('manage-billing').disabled=!portalAvailable||details.hidden;}
}
const checkoutPlan=byId('checkout-plan'),checkoutConfirm=byId('checkout-confirm'),checkoutButton=byId('start-checkout');
const addressPanel=byId('ky-checkout-address');
const addressFields=['ky-address-line1','ky-address-line2','ky-address-city','ky-address-zip'].map(byId);
function clearCheckoutAddress(){for(const field of addressFields)if(field)field.value='';}
function typedKyAddress(){
 if(!checkoutAddressRequired||addressFields.some(field=>!field))return null;
 const [line1,line2,city,postal_code]=addressFields.map(field=>field.value.trim());
 if(!line1||!city||line1.length>200||line2.length>200||city.length>100||!/^[0-9]{5}(-[0-9]{4})?$/.test(postal_code)||
  [line1,line2,city].some(value=>/[\u0000-\u001f\u007f]/.test(value)))return null;
 return {country:'US',state:'KY',line1,line2:line2||null,city,postal_code};
}
function checkoutSelection(){return checkoutChoices.find(p=>p.plan===checkoutPlan.value);}
function updateCheckoutButton(){checkoutButton.disabled=checkoutBusy||!checkoutConfirm.checked||!checkoutSelection()||details.hidden||(checkoutAddressRequired&&!typedKyAddress());}
function renderCheckout(data){
 const known={business:{amountMinor:1900,seats:5},business_plus:{amountMinor:4900,seats:20}};
 const raw=Array.isArray(data.checkoutPlans)?data.checkoutPlans:[];
 checkoutChoices=data.checkoutAvailable===true?raw.filter(p=>p&&Object.hasOwn(known,p.plan)&&p.amountMinor===known[p.plan].amountMinor&&p.seats===known[p.plan].seats&&p.currency==='USD'&&p.interval==='month'):[];
 if(new Set(checkoutChoices.map(p=>p.plan)).size!==checkoutChoices.length)checkoutChoices=[];
 checkoutAddressRequired=data.checkoutAddressRequired===true&&checkoutChoices.length>0;
 if(checkoutAddressRequired&&(!addressPanel||addressFields.some(field=>!field)))checkoutChoices=[];
 clearCheckoutAddress();if(addressPanel)addressPanel.hidden=!checkoutAddressRequired||!checkoutChoices.length;
 checkoutPlan.replaceChildren();checkoutConfirm.checked=false;byId('checkout-feedback').textContent='';
 for(const p of checkoutChoices){
  const option=document.createElement('option');option.value=p.plan;option.textContent=planNames[p.plan]+' — '+new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(p.amountMinor/100)+'/month'+(checkoutAddressRequired?' + applicable tax':'')+' · '+p.seats+' seats';checkoutPlan.append(option);
 }
 byId('checkout-panel').hidden=!checkoutChoices.length;updateCheckoutButton();
}
function checkoutUrl(value){
 if(typeof value!=='string')throw Error('Invalid checkout destination');
 const u=new URL(value);
 if(u.origin!=='https://checkout.stripe.com'||u.username||u.password||!/^\/(c|g)\/pay\/cs_live_[A-Za-z0-9_]{1,192}$/.test(u.pathname))throw Error('Invalid checkout destination');
 return u.href;
}
async function startCheckout(){
 const plan=checkoutSelection(),billingAddress=typedKyAddress();
 if((checkoutAddressRequired&&!billingAddress)||checkoutBusy||!checkoutConfirm.checked||!plan||details.hidden)return;
 const current=generation,workspace=select.value;
 checkoutBusy=true;updateCheckoutButton();checkoutPlan.disabled=true;checkoutConfirm.disabled=true;for(const field of addressFields)if(field)field.disabled=true;
 byId('checkout-feedback').textContent='Preparing secure Stripe checkout…';
 try{
  const result=await customerRequest('checkout-live',{method:'POST',body:{workspace,plan:plan.plan,confirmation:'START PAID SUBSCRIPTION',...(checkoutAddressRequired?{billingAddress}:{})}});
  if(current!==generation||workspace!==select.value)return;
  if(result.checkoutCreated!==true)throw Error('Unexpected checkout response');
  location.assign(checkoutUrl(result.url));
 }catch{if(current===generation)byId('checkout-feedback').textContent='Unable to confirm checkout. Refresh membership before trying again; contact support if checkout remains unavailable.';}
 finally{
  checkoutBusy=false;checkoutPlan.disabled=false;checkoutConfirm.disabled=false;checkoutConfirm.checked=false;for(const field of addressFields)if(field)field.disabled=false;
  if(current===generation)clearCheckoutAddress();
  // Require a fresh server response for any further attempt after a POST.
  if(current===generation){checkoutChoices=[];checkoutButton.disabled=true;}else updateCheckoutButton();
 }
}
checkoutPlan.addEventListener('change',()=>{checkoutConfirm.checked=false;updateCheckoutButton();});
checkoutConfirm.addEventListener('change',updateCheckoutButton);
for(const field of addressFields)if(field)field.addEventListener('input',()=>{checkoutConfirm.checked=false;updateCheckoutButton();});
checkoutButton.addEventListener('click',startCheckout);
const refundStatuses={pending:'Request received',approved:'Approved; awaiting refund confirmation',completed:'Refund completed',denied:'Contact support for individual review'};
async function loadRefunds(workspace,current){
 try{
  const data=await customerRequest('refund-live?'+new URLSearchParams({workspace}));
  if(current!==generation||workspace!==select.value)return;
  const list=byId('refund-purchases');list.replaceChildren();
  const purchases=Array.isArray(data.purchases)?data.purchases:[];
  if(!purchases.length){list.textContent='No paid subscription purchases yet.';return;}
  for(const p of purchases){
   if(typeof p.purchaseId!=='string'||!Number.isSafeInteger(p.amountMinor)||p.amountMinor<=0||!Number.isSafeInteger(p.paidAt))continue;
   const row=document.createElement('div'),label=document.createElement('p');
   label.textContent=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(p.amountMinor/100)+' · '+new Date(p.paidAt*1000).toLocaleDateString();
   row.append(label);
   if(p.reviewId){const note=document.createElement('p');note.textContent=Object.hasOwn(refundStatuses,p.reviewStatus)?refundStatuses[p.reviewStatus]:'Refund request under review';row.append(note);}
   else if(p.eligible===true){const button=document.createElement('button');button.type='button';button.textContent='Request full refund';button.addEventListener('click',async()=>{
    if(button.disabled||current!==generation||workspace!==select.value)return;
    button.disabled=true;byId('refund-feedback').textContent='Submitting refund request…';
    try{const result=await customerRequest('refund-live',{method:'POST',body:{action:'request',workspace,purchaseId:p.purchaseId}});if(current!==generation)return;if(result.status!=='pending'||result.refundSent!==false)throw Error('Unexpected refund response');byId('refund-feedback').textContent='Your request has been received. Refunds are confirmed when processing is complete.';await loadRefunds(workspace,current);}
    catch{if(current===generation){byId('refund-feedback').textContent='Unable to confirm your request. Refresh before trying again or contact support.';await loadRefunds(workspace,current);}}
   });row.append(button);}
   else{const note=document.createElement('p');note.textContent='Contact support for individual review.';row.append(note);}
   list.append(row);
  }
 }catch{if(current===generation)byId('refund-feedback').textContent='Refund information unavailable. Contact support if you need assistance.';}
}
select.addEventListener('change',load);refresh.addEventListener('click',load);byId('manage-billing').addEventListener('click',openPortal);start();

