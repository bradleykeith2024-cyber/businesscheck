import {customerSession,customerWorkspaces,customerLogout} from './customer-api.js';
export async function mountCustomerDashboard(root){
 try{await customerSession();}catch{return;}
 const status=document.createElement('p'),select=document.createElement('select'),logout=document.createElement('button');
 status.setAttribute('role','status');select.setAttribute('aria-label','Customer workspace');logout.type='button';logout.textContent='Sign out';
 root.replaceChildren(status,select,logout);
 try{
 const {workspaces}=await customerWorkspaces();
 const placeholder=new Option('Choose a cloud workspace','');placeholder.disabled=true;placeholder.selected=true;select.add(placeholder);
 for(const workspace of workspaces)select.add(new Option(workspace.name+' ('+workspace.role+')',workspace.id));
 status.textContent='Signed in. Local prototype records are not synced.';
 select.onchange=()=>root.dispatchEvent(new CustomEvent('bc:workspace-selected',{detail:{workspace:select.value},bubbles:true}));
 }catch{status.textContent='Unable to load cloud workspaces.';select.disabled=true;}
 logout.onclick=async()=>{logout.disabled=true;try{await customerLogout();location.reload();}catch{status.textContent='Sign out failed. Retry.';logout.disabled=false;}};
}
