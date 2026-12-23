import {customerRequest} from './customer-api.js';
const groups=[
 ['documents','Business documents and saved records'],
 ['jobs','Scheduled jobs'],['leads','Website leads and consent'],
 ['bookings','Bookings and contact history'],['signatures','Signature requests and signed documents'],
 ['team','Team and invitations'],['billing','Membership, payments and usage']
];
const documents=['profile','preferences','drafts','customers','campaigns','performance','training','jobs','estimates','contracts','insights','content','chats','growth','website'];
// A malformed 2xx response must never be reported as a successful privacy operation.
const validPending=p=>p!==null&&typeof p==='object'&&!Array.isArray(p)&&
 typeof p.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.id)&&Number.isSafeInteger(p.requested_at)&&p.requested_at>=0;
class UnverifiedPrivacyResponse extends Error {}
export function verifiedPrivacyState(action,result){
 if(result===null||typeof result!=='object'||Array.isArray(result)||!Object.hasOwn(result,'pending'))throw new UnverifiedPrivacyResponse('Missing privacy state');
 const pending=result.pending;
 if(action==='status'&&(pending===null||validPending(pending)))return pending;
 if(action==='request_deletion'&&validPending(pending)&&result.deletionPerformed===false)return pending;
 if(action==='cancel_deletion'&&pending===null&&result.cancelled===true)return null;
 throw new UnverifiedPrivacyResponse('Unverified privacy state');
}

export async function mountPrivacyControls(root,workspace){
 const description=document.createElement('p');
 description.textContent='Download records from this cloud workspace. Exports can contain confidential business and customer information; store them securely. Browser-only records, login credentials, internal records and external provider data are not included.';
 const label=document.createElement('label'),category=document.createElement('select'),download=document.createElement('button');
 label.textContent='Data to export ';label.append(category);
 for(const [key,title] of groups)category.add(new Option(title,key));
 const individual=document.createElement('optgroup');individual.label='Individual saved records';
 for(const key of documents)individual.append(new Option(key[0].toUpperCase()+key.slice(1),'document:'+key));
 category.append(individual);
 download.type='button';download.textContent='Download JSON';
 const heading=document.createElement('h3');heading.textContent='Request workspace deletion';
 const explanation=document.createElement('p');
 explanation.textContent='This submits a request for manual review. Nothing is deleted automatically, and any active subscription must be handled separately. You can cancel a pending request. Contact support for account-level deletion or records outside these exports.';
 const confirmLabel=document.createElement('label'),confirmation=document.createElement('input'),submit=document.createElement('button'),cancel=document.createElement('button');
 confirmation.type='text';confirmation.autocomplete='off';confirmation.maxLength=26;confirmation.placeholder='REQUEST WORKSPACE DELETION';confirmation.setAttribute('aria-label','Type REQUEST WORKSPACE DELETION');
 confirmLabel.textContent='Type REQUEST WORKSPACE DELETION to confirm. ';confirmLabel.append(confirmation);
 submit.type=cancel.type='button';submit.textContent='Submit deletion request';cancel.textContent='Cancel pending request';
 const status=document.createElement('p');status.setAttribute('role','status');
 root.replaceChildren(description,label,download,heading,explanation,confirmLabel,submit,cancel,status);
 let pending=null,busy=false,ready=false;
 function update(){
  category.disabled=download.disabled=!ready||busy;
  confirmLabel.hidden=submit.hidden=!!pending||!ready;
  cancel.hidden=!pending||!ready;
  confirmation.disabled=busy||!ready;
  submit.disabled=busy||!ready||confirmation.value!=='REQUEST WORKSPACE DELETION';
  cancel.disabled=busy||!ready||!pending;
 }
 confirmation.oninput=update;update();
 const path='workspace-privacy?'+new URLSearchParams({workspace});
 const setStatus=message=>{if(root.isConnected)status.textContent=message;};
 try{
  const state=await customerRequest(path);
  if(!root.isConnected)return;
  pending=verifiedPrivacyState('status',state);ready=true;
  setStatus(pending?'A deletion request is pending review. No data has been deleted.':'Data controls ready.');
 }catch{
  setStatus('Workspace data controls are unavailable.');update();return;
 }
 update();
 async function perform(action,extra={}){
  if(busy||!ready||!root.isConnected)return;
  busy=true;update();
  try{
   const result=await customerRequest(path,{method:'POST',body:{action,...extra}});
   if(!root.isConnected)return;
   if(action==='export'){
    if(result.format!=='businesscheck-workspace-export-v1'||result.workspace?.id!==workspace||result.section!==extra.section)throw Error('Unexpected export');
    const blob=new Blob([JSON.stringify(result,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='businesscheck-'+extra.section.replace(':','-')+'-'+new Date().toISOString().slice(0,10)+'.json';
    root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    setStatus('Export downloaded. Keep it private.');
   }else{
    pending=verifiedPrivacyState(action,result);confirmation.value='';
    setStatus(pending?'Deletion request submitted for manual review. No data has been deleted.':'Pending deletion request cancelled.');
   }
  }catch(error){
   if(error instanceof UnverifiedPrivacyResponse){ready=false;setStatus('Unable to verify the deletion request status. Reload this workspace before retrying.');return;}
   setStatus(error.status===413?'That section is too large. Download individual saved records or contact support.':error.status===429?'Too many requests. Try again later.':error.status===409?'Request changed. Reload this workspace before retrying.':'Unable to complete the request. Try again.');
  }finally{busy=false;if(root.isConnected)update();}
 }
 download.onclick=()=>perform('export',{section:category.value});
 submit.onclick=()=>{if(confirmation.value==='REQUEST WORKSPACE DELETION'&&!pending)void perform('request_deletion',{confirmation:confirmation.value});};
 cancel.onclick=()=>{if(pending)void perform('cancel_deletion',{requestId:pending.id});};
}
