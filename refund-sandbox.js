import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const categories={satisfaction:'Satisfaction guarantee',billing_error:'Billing error',legal:'Legal request',other:'Individual review'};
const states={pending:'Pending review',approved:'Approved — awaiting verified refund',completed:'Completed',declined:'Declined'};
let busy=false,allowed=false,workspaces=[],purchases=[],reviews=[],reserve=null;
const status=s=>{$('status').textContent=s;};
const money=(n,c='USD')=>Number.isSafeInteger(n)&&c==='USD'?new Intl.NumberFormat('en-US',{style:'currency',currency:c}).format(n/100):'Amount unavailable';
const date=n=>Number.isSafeInteger(n)&&n>=0?new Date(n*1000).toLocaleString():'Date unavailable';
function el(tag,value){const e=document.createElement(tag);e.textContent=value;return e;}
function renderReserve(){
 const root=$('reserve');root.replaceChildren();
 if(!reserve){root.append(el('p','Reserve estimate unavailable or not enabled.'));return;}
 if(!reserve.groups.length){root.append(el('p','No outstanding confirmed test subscription receipts.'));return;}
 for(const group of reserve.groups){
  const card=document.createElement('article');
  // The current sandbox ledger uses USD. Unknown currency minor units are
  // displayed literally instead of assuming every currency has two decimals.
  const amount=n=>group.currency==='USD'?money(n):String(n)+' '+group.currency+' minor units';
  card.append(el('strong',group.currency+' · '+group.receiptCount+' outstanding receipts'),
   el('p','Outstanding subscription principal: '+amount(group.outstandingMinor)),
   el('p','Required policy hold (not a verified bank balance): '+amount(group.heldMinor)),
   el('p','Within guarantee window: '+amount(group.windowMinor)),
   el('p','Refund or dispute review / reconciliation: '+amount(group.reviewMinor)),
   el('p','Unverified receipt timing: '+amount(group.unverifiedMinor)),
   el('p','Window expired — still awaiting settlement and bank reconciliation: '+amount(group.awaitingSettlementMinor)),
   el('p','Spendable cash: Not verified. No funds moved.'));
  root.append(card);
 }
 root.append(el('p','Snapshot: '+date(reserve.asOf)));
}
function render(){
 $('history').replaceChildren();$('purchase').replaceChildren();$('reviews').replaceChildren();
 for(const p of purchases){
  const a=document.createElement('article');
  a.append(el('strong',money(p.amountMinor)),el('p','Purchased '+date(p.paidAt)),el('p',Object.hasOwn(states,p.reviewStatus)?states[p.reviewStatus]:p.reviewId?'Review recorded':'No request recorded'));
  $('history').append(a);
  if(!p.reviewId&&typeof p.purchaseId==='string'){const o=el('option',money(p.amountMinor)+' · '+date(p.paidAt));o.value=p.purchaseId;$('purchase').append(o);}
 }
 if(!purchases.length)$('history').append(el('p','No initial membership purchases recorded.'));
 $('request-form').hidden=!$('purchase').options.length;
 $('purchase-status').textContent=$('request-form').hidden?'No purchases currently available for a new request.':'Select an initial membership purchase.';
 for(const r of reviews){
  const a=document.createElement('article');
  a.append(el('strong',money(r.gross_minor,r.currency)+' · '+(categories[r.category]??'Individual review')),el('p','Business reference: '+r.workspace_id),el('p','Requested '+date(r.requested_at)),el('p',states[r.status]??'Review required'));
  if(r.status==='pending'&&r.category==='satisfaction'){
   const b=el('button','Approve test request');b.type='button';b.addEventListener('click',()=>approve(r.review_id));a.append(b);
  }else if(r.status==='pending')a.append(el('p','Individual review required; no automatic account restriction.'));
  $('reviews').append(a);
 }
 if(!reviews.length)$('reviews').append(el('p','No pending or approved requests.'));
 renderReserve();
 $('optional-feedback').hidden=!purchases.some(p=>p.reviewId);
 for(const e of document.querySelectorAll('button,select'))e.disabled=busy;
}
async function loadPurchases(){
 purchases=[];
 const workspace=$('workspace').value;
 if(workspace){const d=await customerRequest('refund-sandbox?'+new URLSearchParams({workspace}));if(d.testMode!==true||!Array.isArray(d.purchases))throw Error('Invalid response');purchases=d.purchases;}
}
async function loadAdmin(){
 reviews=[];reserve=null;$('admin').hidden=true;
 try{const d=await customerRequest('refund-sandbox?admin=true');if(d.testMode!==true||!Array.isArray(d.reviews))throw Error('Invalid response');reviews=d.reviews;$('admin').hidden=false;
  try{
   const r=await customerRequest('refund-sandbox?admin=true&reserve=true');
   if(r.testMode===true&&r.reserve?.bankingVerified===false&&r.reserve?.fundsMoved===false&&Array.isArray(r.reserve.groups))reserve=r.reserve;
  }catch{/* Read-only reserve is an independently gated optional diagnostic. */}
 }
 catch(e){if(e.status!==403)throw e;}
}
async function refresh(message){
 if(busy)return;busy=true;render();status('Loading test refund records…');
 try{
  const d=await customerRequest('payment-sandbox');
  if(d.testMode!==true||!Array.isArray(d.workspaces))throw Error('Invalid response');
  allowed=true;workspaces=d.workspaces;const prior=$('workspace').value;$('workspace').replaceChildren();
  for(const w of workspaces){if(typeof w.id!=='string')continue;const o=el('option',w.name??'Test business');o.value=w.id;$('workspace').append(o);}
  if(workspaces.some(w=>w.id===prior))$('workspace').value=prior;
  await loadPurchases();await loadAdmin();$('customer').hidden=!workspaces.length;$('refresh').hidden=false;
  status(message??'Test refund records updated.');
 }catch(e){allowed=false;purchases=[];reviews=[];reserve=null;$('customer').hidden=true;$('admin').hidden=true;$('refresh').hidden=true;status(e.status===401?'Sign in using a staging account.':'Refund sandbox unavailable.');}
 finally{busy=false;render();}
}
async function submit(body,message){
 if(busy||!allowed)return;busy=true;render();status('Saving test refund record…');
 try{
  const d=await customerRequest('refund-sandbox',{method:'POST',body});
  if(d.testMode!==true||d.refundSent!==false)throw Error('Invalid response');
  busy=false;await refresh(message);
 }catch(e){status(e.status===409?'Request already exists or requires individual review.':e.status===403?'Not authorized.':'Unable to save request.');busy=false;render();}
}
async function approve(reviewId){
 if(!reviews.some(r=>r.review_id===reviewId&&r.status==='pending'&&r.category==='satisfaction'))return;
 if(!window.confirm('Record approval for this test satisfaction refund? This does not send money.'))return;
 await submit({action:'approve',reviewId},'Approval recorded. No refund was sent.');
}
$('request-form').addEventListener('submit',e=>{e.preventDefault();const purchaseId=$('purchase').value,category=$('category').value;if(!purchases.some(p=>p.purchaseId===purchaseId&&!p.reviewId)||!Object.hasOwn(categories,category))return;submit({action:'request',workspace:$('workspace').value,purchaseId,category},'Request recorded. No refund was sent.');});
$('workspace').addEventListener('change',async()=>{if(busy)return;busy=true;purchases=[];render();try{await loadPurchases();status('Test purchases updated.');}catch{status('Unable to load purchases.');}finally{busy=false;render();}});
$('refresh').addEventListener('click',()=>refresh());
refresh();
