import {customerRequest} from './customer-api.js';
const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
const route=params=>'team-invitations?'+new URLSearchParams(params);
// Submit acceptance once. A network error or malformed acknowledgement is
// ambiguous: the server might already have granted the membership.
export async function acceptTeamInvitation(id,request=customerRequest){
 try{const result=await request(route({action:'accept',id}),{method:'POST'});return result?.accepted===true?'confirmed':'uncertain';}
 catch{return 'uncertain';}
}
export function mountTeamInvitations(root,workspace=null){
 const owner=workspace!==null,refresh=el('button','Refresh invitations'),reloadWorkspace=el('button','Reload workspace list'),status=el('p'),list=el('ul'),form=el('form'),email=el('input'),send=el('button','Create invitation');
 refresh.type=reloadWorkspace.type='button';reloadWorkspace.hidden=true;reloadWorkspace.onclick=()=>window.location.reload();status.setAttribute('role','status');email.type='email';email.required=true;email.maxLength=254;email.autocomplete='off';email.setAttribute('aria-label','Employee email');send.type='submit';
 form.append(el('label','Employee email: '),email,send);
 root.replaceChildren(el('h3',owner?'Invite employees':'Your team invitations'),el('p',owner?'Invitations expire after seven days. Ask the employee to sign in with the invited email address; no automatic email is sent.':'Accept an invitation to join a business as a member.'),...(owner?[form]:[]),refresh,status,reloadWorkspace,list);
 let busy=false,reloadRequired=false;
 function setBusy(value){busy=value;refresh.disabled=value||reloadRequired;reloadWorkspace.disabled=value;email.disabled=send.disabled=value;for(const button of list.querySelectorAll('button'))button.disabled=value;}
 async function load(){
  list.replaceChildren();
  const data=await customerRequest(route(owner?{workspace}:{}));
  if(!Array.isArray(data.invitations))throw Error('Invalid invitations');
  for(const invite of data.invitations){
   if(typeof invite.id!=='string'||typeof (owner?invite.email:invite.workspace_name)!=='string'||!Number.isSafeInteger(invite.expires_at))throw Error('Invalid invitation');
   const row=el('li'),button=el('button',owner?'Cancel invitation':'Accept invitation'),label=owner?invite.email:invite.workspace_name;
   row.append(el('span',label+' — expires '+new Date(invite.expires_at*1000).toLocaleString()+' '));button.type='button';button.setAttribute('aria-label',button.textContent+' for '+label);
   button.onclick=()=>void perform(async()=>{
    if(!window.confirm((owner?'Cancel invitation for ':'Join ')+label+'?'))return false;
    if(owner){await customerRequest(route({workspace,id:invite.id}),{method:'DELETE'});return true;}
    const outcome=await acceptTeamInvitation(invite.id);
    reloadRequired=true;list.replaceChildren();reloadWorkspace.hidden=false;
    status.textContent=outcome==='confirmed'?'Invitation accepted. Reload the workspace list to open the new business.':'Acceptance could have completed. Reload the workspace list before trying again.';
    if(outcome==='confirmed'){try{window.location.reload();}catch{/* The visible reload button remains available. */}}
    return false;
   });row.append(button);list.append(row);
  }
  status.textContent=data.invitations.length?'Pending invitations loaded.':'No pending invitations.';
 }
 async function perform(action){
  if(busy||reloadRequired)return;setBusy(true);
  try{if(action&&await action()===false)return;await load();}
  catch{list.replaceChildren();status.textContent='Unable to confirm invitation operation. Refresh before retrying.';}
  finally{setBusy(false);}
 }
 form.onsubmit=e=>{e.preventDefault();if(!owner||busy||!form.reportValidity())return;void perform(async()=>{await customerRequest(route({workspace,action:'invite'}),{method:'POST',body:{email:email.value.trim()}});email.value='';return true;});};
 refresh.onclick=()=>void perform();void perform();
}
