import {customerWorkspaces,customerRequest} from './customer-api.js';
const byId=id=>document.getElementById(id);
const select=byId('workspace'),refresh=byId('refresh'),details=byId('details'),status=byId('status');
const planNames={free:'Free',professional:'Professional',business:'Business',business_plus:'Business Plus',enterprise:'Enterprise'};
const statusNames={active:'Active',free:'Free',cancelled:'Cancelled',past_due:'Payment past due',review_required:'Review required'};
const count=value=>Number.isSafeInteger(value)&&value>=0?value.toLocaleString():null;
let generation=0;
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
 const teamMessages={not_enforced:'Seat limits are not enforced in the current pilot.',unconfigured:'Team capacity is not configured; new invitations are unavailable.',plan_not_eligible:'Your current plan is not eligible for new team invitations.',limited:'Pending invitations reserve seats until accepted, cancelled or expired.'};
 byId('seat-note').textContent=Object.hasOwn(teamMessages,capacity.state)?teamMessages[capacity.state]:'Team capacity information is unavailable.';
 if(capacity.state==='limited'&&Number.isSafeInteger(capacity.remaining)&&capacity.remaining===0)byId('seat-note').textContent+=' No additional seats are available.';
 byId('restriction').hidden=data.paidRestricted!==true;
 byId('period').textContent=/^\d{4}-(0[1-9]|1[0-2])$/.test(data.period)?'Usage period: '+data.period+' (UTC)':'Usage period unavailable';
 usage('ai',data.usage?.ai,data.allowances?.ai,data.remaining?.ai);
 usage('search',data.usage?.search,data.allowances?.search,data.remaining?.search);
 const date=Number.isSafeInteger(data.usageResetAt)&&data.usageResetAt>0?new Date(data.usageResetAt*1000):null;
 byId('usage-reset').textContent=date&&!Number.isNaN(date.valueOf())?'Next usage period: '+date.toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric',timeZone:'UTC'})+' (UTC)':'Usage reset date unavailable.';
 byId('ai-status').textContent=data.aiServiceEnabled===false?'Customer AI is currently disabled.':data.aiServiceEnabled===true?'AI is enabled by configuration; other limits and service availability still apply.':'AI service status unavailable.';
}
function errorMessage(error){
 if(error?.status===401)return 'Sign in to BusinessCheck to view your membership.';
 if(error?.status===404)return 'This business is not available to your account.';
 return 'Membership information is currently unavailable. Please try again.';
}
async function load(){
 const current=++generation,workspace=select.value;
 details.hidden=true;status.textContent='Loading membership…';refresh.disabled=true;
 try{
  const data=await customerRequest('membership?'+new URLSearchParams({workspace}));
  if(current!==generation)return;
  render(data);details.hidden=false;status.textContent='Membership information updated.';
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
select.addEventListener('change',load);refresh.addEventListener('click',load);start();
