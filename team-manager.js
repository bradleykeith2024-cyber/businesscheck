import {customerRequest} from './customer-api.js';

export function mountTeamManager(root,workspace){
 const el=(tag,label)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=label;return n;};
 const refresh=el('button','Refresh team'),status=el('p'),list=el('ul');
 refresh.type='button';status.setAttribute('role','status');
 root.replaceChildren(el('h2','Team management'),el('p','Owners can grant or remove administrator access. Administrators can access private business records; members have limited access. Owners cannot be removed here.'),refresh,status,list);
 let busy=false;
 const route=params=>'team?'+new URLSearchParams({workspace,...params});
 function setBusy(value){busy=value;refresh.disabled=value;for(const control of list.querySelectorAll('button'))control.disabled=value||control.dataset.planBlocked==='true';}
 function render(data){
  if(!Array.isArray(data.members))throw Error('Invalid team roster');
  list.replaceChildren();
  for(const member of data.members){
   if(typeof member.id!=='string'||typeof member.email!=='string'||!['owner','admin','member'].includes(member.role))throw Error('Invalid team member');
   const row=el('li');row.append(el('span',member.email+' — '+member.role+' '));
   if(member.role!=='owner'){
    const role=member.role==='admin'?'member':'admin';
    const change=el('button',role==='admin'?'Make administrator':'Make member'),remove=el('button','Remove access');
    change.type=remove.type='button';
    if(role==='admin'&&member.canPromote===false){change.dataset.planBlocked='true';change.disabled=true;change.title='Current plan, seat capacity or account restrictions do not permit administrator promotion.';}change.setAttribute('aria-label',change.textContent+' for '+member.email);remove.setAttribute('aria-label','Remove access for '+member.email);
    change.onclick=()=>void mutate(member,role);
    remove.onclick=()=>void mutate(member,null);
    row.append(change,remove);
   }
   list.append(row);
  }
  status.textContent=data.truncated?'Showing first 200 team members.':'Team roster loaded.';
  if(data.members.some(m=>m.role==='member'&&m.canPromote===false))status.textContent+=' Some administrator promotions are unavailable under current plan, capacity or account restrictions. Demotion and removal remain available.';
 }
 async function load(){
  if(busy)return;
  list.replaceChildren();setBusy(true);status.textContent='Loading team…';
  try{render(await customerRequest(route({})));}catch{list.replaceChildren();status.textContent='Team unavailable. Only current workspace owners may view it.';}
  finally{setBusy(false);}
 }
 async function mutate(member,role){
  if(busy)return;
  const message=role?'Change '+member.email+' to '+role+'?'+(role==='admin'?' This grants access to private business records.':''):'Remove '+member.email+' from this workspace?';
  if(!window.confirm(message))return;
  setBusy(true);status.textContent='Updating access…';
  try{
   await customerRequest(route({account:member.id,expectedRole:member.role,...(role?{role}:{})}),{method:role?'PATCH':'DELETE'});
   list.replaceChildren();
   try{render(await customerRequest(route({})));status.textContent='Team updated. '+status.textContent;}
   catch{list.replaceChildren();status.textContent='Access updated; refresh to view the roster.';}
  }catch{list.replaceChildren();status.textContent='Change not confirmed. Refresh the roster before trying again.';}
  finally{setBusy(false);}
 }
 refresh.onclick=()=>void load();void load();
}
