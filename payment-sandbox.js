import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const names={free:'Free',professional:'Professional',business:'Business',business_plus:'Business Pro',enterprise:'Enterprise'};
let model=null,busy=false;
const setStatus=s=>{$('status').textContent=s;};
const selected=()=>model?.workspaces.find(w=>w.id===$('workspace').value);
function render(){
 const w=selected();
 $('plan-status').textContent=w?'Recorded plan: '+(Object.hasOwn(names,w.plan)?names[w.plan]:'Review required'):'';
 for(const [id,field] of [['subscription','checkoutAvailable'],['portal','portalAvailable'],['tip','tipsAvailable']])$(id).hidden=w?.[field]!==true;
 $('controls').hidden=!w;
 for(const b of document.querySelectorAll('#controls button, #controls input, #controls select'))b.disabled=busy;
}
async function refresh(){
 if(busy)return;busy=true;const prior=$('workspace').value;model=null;render();setStatus('Checking sandbox availability…');
 try{
  const d=await customerRequest('payment-sandbox');
  if(d.testMode!==true||!Array.isArray(d.workspaces)||!Array.isArray(d.plans))throw Error('Invalid sandbox response');
  model=d;$('workspace').replaceChildren();$('plan').replaceChildren();
  for(const w of d.workspaces){if(typeof w.id!=='string')continue;const option=document.createElement('option');option.value=w.id;option.textContent=typeof w.name==='string'?w.name:'Test business';$('workspace').append(option);}
  if(d.workspaces.some(w=>w.id===prior))$('workspace').value=prior;
  for(const p of d.plans){if(!Object.hasOwn(names,p.plan)||!Number.isSafeInteger(p.amountMinor)||p.amountMinor<=0)continue;const o=document.createElement('option');o.value=p.plan;o.textContent=names[p.plan]+' — '+new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(p.amountMinor/100)+'/month'+(d.taxExclusive===true?' + applicable tax':'');$('plan').append(o);}
  setStatus(selected()?'Sandbox available. Choose an action below.':'No owned test businesses are available.');
 }catch(e){setStatus(e.status===401?'Sign in using a staging test account.':'Sandbox billing is unavailable on this host. No live payment can be initiated here.');}
 finally{busy=false;render();}
}
async function start(action,extra={}){
 if(busy||!selected())return;
 const field={subscription:'checkoutAvailable',tip:'tipsAvailable',portal:'portalAvailable'}[action];
 if(selected()[field]!==true)return;
 busy=true;render();setStatus('Preparing secure Stripe test session…');
 try{
  const d=await customerRequest('payment-sandbox',{method:'POST',body:{action,workspace:selected().id,...extra}});
  if(d.testMode!==true||typeof d.url!=='string')throw Error('Invalid session');
  const u=new URL(d.url),origin=action==='portal'?'https://billing.stripe.com':'https://checkout.stripe.com';
  if(u.origin!==origin||u.username||u.password)throw Error('Invalid destination');
  location.assign(d.url);
 }catch(e){setStatus(e.status===409?'Checkout unavailable or already pending. Do not retry an unresolved payment.':'Unable to open test checkout. Contact the test administrator if reconciliation is required.');busy=false;render();}
}
$('workspace').addEventListener('change',()=>{$('consent').checked=false;render();});
$('refresh').addEventListener('click',refresh);
$('subscribe-form').addEventListener('submit',e=>{e.preventDefault();start('subscription',{plan:$('plan').value});});
$('portal-button').addEventListener('click',()=>start('portal'));
$('tip-form').addEventListener('submit',e=>{e.preventDefault();const raw=$('amount').value;if(!/^\d+(?:\.\d{1,2})?$/.test(raw)||!$('consent').checked)return;const amountMinor=Math.round(Number(raw)*100);if(amountMinor<100||amountMinor>10000)return;start('tip',{amountMinor,consent:true});});
refresh();
