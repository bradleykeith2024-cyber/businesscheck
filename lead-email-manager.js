import {customerRequest} from './customer-api.js';

const descriptions={
 sending:'Processing — do not send a duplicate',
 accepted:'Accepted by email provider — delivery not verified',
 failed:'Provider rejected the request — review before contacting',
 uncertain:'Outcome unknown — verify before contacting',
 skipped:'Skipped — no automatic email sent'
};
export function mountLeadEmailSettings(root,workspace){
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const panel=el('details'),status=el('p'),availability=el('p'),history=el('div'),form=el('form'),enabled=el('input'),label=el('label'),save=el('button','Save email settings'),refresh=el('button','Refresh email history');
 enabled.type='checkbox';save.type='submit';refresh.type='button';status.setAttribute('role','status');
 label.append(enabled,document.createTextNode(' Automatically follow up with consenting email leads'));
 form.append(label,el('p','Only leads who separately opt in qualify. Contacted leads become eligible after 48 hours and quoted leads after 72 hours. Maximum one automatic follow-up within 14 days of the request. Existing leads are not enrolled without consent. Review email history before contacting manually.'),save);
 panel.append(el('summary','Automatic lead follow-ups'),availability,status,form,refresh,el('h4','Recent email attempts'),history);
 root.replaceChildren(panel);
 let data=null,busy=false,dirty=false,loaded=false;
 const path='lead-email?'+new URLSearchParams({workspace});
 const live=()=>root.isConnected;
 function controls(){
  refresh.disabled=busy;
  enabled.disabled=busy||!loaded||(!data?.providerConfigured&&!data?.settings?.enabled);
  save.disabled=busy||!loaded||!dirty||(enabled.checked&&!data?.providerConfigured);
 }
 function render(){
  enabled.checked=data.settings.enabled===1;dirty=false;
  availability.textContent=data.providerConfigured?'Email provider configuration detected. Scheduled processing must also be deployed.':'Automatic sending is unavailable until the platform configures email delivery. You can disable existing settings.';
  history.replaceChildren();
  if(!data.history.length)history.append(el('p','No automatic email attempts recorded.'));
  for(const attempt of data.history){
   const article=el('article');article.style.cssText='border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin:8px 0;overflow-wrap:anywhere;';
   const kind=attempt.lead_status==='quoted'?'Quote follow-up':'Service request follow-up';
   article.append(el('h5',kind),el('p',descriptions[attempt.state]??'Unknown status — review manually'),el('p','Attempted: '+new Date(attempt.attempted_at*1000).toLocaleString()+' (device time)'),el('p','Lead reference: '+attempt.lead_id),el('p',attempt.withdrawn_at?'Consent withdrawn':'No withdrawal recorded'));
   if(attempt.finished_at!==null&&Number.isFinite(attempt.finished_at))article.append(el('p','Processing ended: '+new Date(attempt.finished_at*1000).toLocaleString()));
   history.append(article);
  }
  if(data.truncated)history.append(el('p','Showing the 100 most recent attempts.'));
 }
 async function load(){
  const next=await customerRequest(path);if(!live())return;
  if(!next.settings||![0,1].includes(next.settings.enabled)||!Number.isSafeInteger(next.settings.revision)||typeof next.providerConfigured!=='boolean'||!Array.isArray(next.history))throw Error('Invalid response');
  data=next;loaded=true;render();
 }
 function failure(error){return error.status===409?'Settings changed or the quote page is disabled. Refresh before trying again.':error.status===503?'Email notifications are unavailable or not configured.':'Unable to load or save email settings.';}
 async function reload(){
  if(busy||!live())return;
  if(dirty&&!confirm('Discard unsaved email settings?'))return;
  busy=true;controls();status.textContent='Loading email settings…';
  try{await load();if(live())status.textContent='Email settings and history refreshed.';}
  catch(error){if(live()){loaded=false;status.textContent=failure(error);}}
  finally{busy=false;if(live())controls();}
 }
 enabled.onchange=()=>{dirty=enabled.checked!==(data?.settings.enabled===1);controls();};
 form.onsubmit=async event=>{
  event.preventDefault();if(busy||!loaded||!dirty||!live()||(enabled.checked&&!data.providerConfigured))return;
  if(enabled.checked&&!confirm('Enable one automatic follow-up for eligible leads who separately consent?'))return;
  busy=true;controls();status.textContent='Saving email settings…';
  try{
   await customerRequest(path,{method:'POST',body:{enabled:enabled.checked,revision:data.settings.revision}});
   if(!live())return;
   dirty=false;
   try{await load();if(live())status.textContent='Email settings saved.';}catch{if(live()){loaded=false;status.textContent='Saved, but refresh failed. Refresh before making changes.';}}
  }catch(error){if(live()){status.textContent=failure(error);if(error.status===409)loaded=false;}}
  finally{busy=false;if(live())controls();}
 };
 refresh.onclick=reload;panel.ontoggle=()=>{if(panel.open&&!loaded&&!busy)void reload();};controls();
}
