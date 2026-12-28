import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const categories={satisfaction:'Satisfaction guarantee',billing_error:'Billing correction',legal:'Legal request',other:'Individual review'};
const states={pending:'Pending review',approved:'Approved; awaiting verified refund',completed:'Completed',denied:'Individual review'};
const executionNotes={unavailable:'Execution is unavailable. Do not submit a refund from this view.',disabled:'Live refund submission is disabled.',individual_review:'Individual review is required. Do not submit a second refund.',local_candidate:'Local eligibility only. Stripe cancellation and original payment still require provider verification.',reserved:'An execution attempt is reserved. Reconcile its outcome; do not retry.',submitted:'A submission is recorded. Wait for signed confirmation; do not retry.',uncertain:'The result is uncertain. Reconcile the original attempt; do not retry.'};
const money=n=>Number.isSafeInteger(n)&&n>0?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100):'Unavailable';
const date=n=>Number.isSafeInteger(n)&&n>=0?new Date(n*1000).toLocaleString():'Unavailable';
let reviews=[],current=null,busy=false,generation=0;
function resetDetail(){current=null;$('detail').hidden=true;$('references').hidden=true;$('refs').replaceChildren();$('execution').hidden=true;$('approve').hidden=true;$('cancel-confirm').checked=false;$('execution-confirm').value='';$('feedback').textContent='';}
function validReview(r){return r&&id(r.reviewId)&&id(r.workspaceId)&&r.currency==='USD'&&Number.isSafeInteger(r.amountMinor)&&r.amountMinor>0;}
function controls(){
 $('refresh').disabled=busy;$('review').disabled=busy||!reviews.length;
 $('approve').disabled=busy||current?.canApprove!==true;
 $('cancel-confirm').disabled=busy;
 $('execution-confirm').disabled=busy;
 $('execute').disabled=busy||current?.executionAvailable!==true||current.executionState!=='local_candidate'||!$('cancel-confirm').checked||$('execution-confirm').value!=='SEND FULL REFUND';
}
function render(r){
 resetDetail();current=r;$('detail').hidden=false;
 $('review-id').textContent=r.reviewId;$('workspace-id').textContent=r.workspaceId;$('category').textContent=Object.hasOwn(categories,r.category)?categories[r.category]:'Individual review';
 $('requested').textContent=date(r.requestedAt);$('amount').textContent=money(r.amountMinor);$('review-status').textContent=Object.hasOwn(states,r.status)?states[r.status]:'Review required';
 $('review-note').textContent=r.ownRequest===true?'You cannot approve or execute your own request.':r.status==='completed'?'Signed provider reconciliation recorded completion.':Object.hasOwn(executionNotes,r.executionState)?executionNotes[r.executionState]:'Individual review required.';
 $('approve').hidden=!(r.ownRequest===false&&r.status==='pending'&&r.category==='satisfaction'&&r.canApprove===true);
 const refs=r.ownRequest===false?r.providerReferences:null;
 if(refs&&typeof refs==='object'){
  for(const [key,label,prefix] of [['subscriptionId','Subscription','sub_'],['paymentId','Payment','pi_'],['chargeId','Charge','ch_'],['refundId','Refund','re_']]){
   const value=refs[key];if(typeof value!=='string'||!value.startsWith(prefix)||!/^[A-Za-z0-9_]{1,200}$/.test(value))continue;
   const p=document.createElement('p');p.textContent=label+': '+value;$('refs').append(p);
  }
  $('references').hidden=!$('refs').children.length;
 }
 $('execution').hidden=!(r.ownRequest===false&&r.status==='approved'&&r.category==='satisfaction'&&r.executionState==='local_candidate'&&r.executionAvailable===true);
 controls();
}
async function refresh(message){
 if(busy)return;const token=++generation,prior=$('review').value;busy=true;resetDetail();$('queue').hidden=true;reviews=[];$('review').replaceChildren();controls();$('status').textContent='Loading administrator review queue…';
 try{
  const data=await customerRequest('refund-admin-live');
  if(token!==generation)return;
  if(!Array.isArray(data.reviews)||!data.reviews.every(validReview))throw Error('Invalid response');
  reviews=data.reviews;
  for(const r of reviews){const o=document.createElement('option');o.value=r.reviewId;o.textContent=money(r.amountMinor)+' · '+(Object.hasOwn(states,r.status)?states[r.status]:'Review required')+' · '+r.workspaceId;$('review').append(o);}
  if(reviews.some(r=>r.reviewId===prior))$('review').value=prior;
  $('queue').hidden=false;$('queue-note').textContent=reviews.length?'Choose a review to inspect its current record.':'No refund requests recorded.';
  $('status').textContent=message??'Review queue updated.';
 }catch(e){reviews=[];$('queue').hidden=true;$('status').textContent=e.status===401?'Sign in with an authorized platform-administrator account.':e.status===403?'Administrator access denied.':'Refund administration is unavailable.';}
 finally{if(token===generation){busy=false;controls();}}
 if(token===generation&&reviews.length)await loadReview();
}
async function loadReview(){
 if(busy)return;const reviewId=$('review').value,token=++generation;resetDetail();if(!reviews.some(r=>r.reviewId===reviewId))return;
 busy=true;controls();
 try{const d=await customerRequest('refund-admin-live?'+new URLSearchParams({reviewId}));if(token!==generation)return;if(!validReview(d.review)||d.review.reviewId!==reviewId)throw Error('Invalid review');render(d.review);}
 catch{resetDetail();$('status').textContent='Review unavailable. Refresh records before taking action.';}
 finally{if(token===generation){busy=false;controls();}}
}
async function act(kind){
 const r=current;if(busy||!r||r.ownRequest!==false||r.reviewId!==$('review').value)return;
 if(kind==='approve'){
  if($('approve').hidden||r.canApprove!==true||!window.confirm('Record approval for '+money(r.amountMinor)+'? Approval does not submit a refund.'))return;
 }else if($('execution').hidden||$('execute').disabled||r.executionAvailable!==true||r.executionState!=='local_candidate'||!$('cancel-confirm').checked||$('execution-confirm').value!=='SEND FULL REFUND')return;
 busy=true;controls();$('feedback').textContent=kind==='approve'?'Recording approval…':'Submitting one refund attempt…';
 try{
  const d=kind==='approve'?await customerRequest('refund-live',{method:'POST',body:{action:'approve',reviewId:r.reviewId}}):await customerRequest('refund-execute-live',{method:'POST',body:{reviewId:r.reviewId,confirmation:'SEND FULL REFUND'}});
  if(kind==='approve'?(d.approved!==true||d.refundSent!==false):(d.submitted!==true||d.refundConfirmed!==false))throw Error('Unconfirmed result');
  busy=false;await refresh(kind==='approve'?'Approval recorded; no refund was submitted.':'Submission recorded. Await signed provider confirmation.');
 }catch{
  // No automatic request replay or optimistic status. Clear all references
  // and controls and require the operator to load the current record again.
  busy=false;resetDetail();controls();$('status').textContent='Action could not be confirmed. Refresh and reconcile the existing record before taking further action.';
 }
}
$('refresh').addEventListener('click',()=>refresh());
$('review').addEventListener('change',loadReview);
$('approve').addEventListener('click',()=>act('approve'));
$('execute').addEventListener('click',()=>act('execute'));
$('cancel-confirm').addEventListener('change',controls);
$('execution-confirm').addEventListener('input',controls);
refresh();
