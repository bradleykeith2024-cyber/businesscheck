import {customerRequest,customerWorkspaces} from './customer-api.js';
const $=id=>document.getElementById(id),form=$('feedback'),select=$('workspace');
const fields=['profile_completed','customer_test_completed','quote_test_completed','job_test_completed'],keys=['ease','return_intent','payment_interest','blocker'];
let busy=false,workspace='';
const status=s=>{$('status').textContent=s;};
function lock(value){busy=value;for(const e of document.querySelectorAll('button,input,select'))e.disabled=value;}
async function load(){
 if(busy||!select.value)return;workspace=select.value;form.hidden=true;lock(true);form.reset();
 try{
  const {feedback}=await customerRequest('pilot-feedback?'+new URLSearchParams({workspace}));
  if(feedback){for(const k of fields)form.elements[k].checked=feedback[k]===true;for(const k of keys)form.elements[k].value=String(feedback[k]);}
  form.hidden=false;status(feedback?'Saved feedback loaded. You can update or remove it.':'Feedback is voluntary.');
 }catch(e){status(e.status===503?'Pilot feedback has not been enabled for this environment yet.':'Pilot feedback is unavailable.');if(select.options.length===1)$('owner').hidden=true;}finally{lock(false);}
}
async function summary(){
 $('summary').hidden=true;$('metrics').replaceChildren();
 try{
  const d=await customerRequest('pilot-feedback?summary=true');
  if(d.selfReported!==true||!d.summary)return;
  const labels={responses:'Business responses',profiles:'Profiles completed',customers:'Customer tests completed',quotes:'Quote tests completed',jobs:'Job tests completed',average_ease:'Average ease (out of 5)',would_return:'Would return',interested_in_paying:'Interested in a paid plan'};
  for(const [key,label] of Object.entries(labels)){const p=document.createElement('p'),v=d.summary[key];p.textContent=label+': '+(typeof v==='number'?(key==='average_ease'?v.toFixed(1):String(v)):'Not available');$('metrics').append(p);}
  const h=document.createElement('h3');h.textContent='Reported obstacles';$('metrics').append(h);
  for(const item of d.blockers??[]){const p=document.createElement('p');p.textContent=String(item.blocker)+': '+String(item.responses);$('metrics').append(p);}
  $('summary').hidden=false;
 }catch{/* Summary is optional and restricted to administrators. */}
}
async function submit(body){
 if(busy||!workspace)return;lock(true);
 try{
  const r=await customerRequest('pilot-feedback?'+new URLSearchParams({workspace}),{method:'POST',body});
  if(body.action==='clear'){if(r.cleared!==true)throw Error('Clear not confirmed');form.reset();status('Saved feedback removed.');}
  else{if(r.saved!==true)throw Error('Save not confirmed');form.elements.consent.checked=false;status('Feedback saved. Thank you.');}
  await summary();
 }catch{status('The change could not be confirmed. Reload before retrying.');form.hidden=true;}
 finally{lock(false);}
}
form.addEventListener('submit',e=>{e.preventDefault();const body={action:'submit',consent:form.elements.consent.checked,...Object.fromEntries(fields.map(k=>[k,form.elements[k].checked])),...Object.fromEntries(keys.map(k=>[k,k==='ease'?Number(form.elements[k].value):form.elements[k].value]))};submit(body);});
$('clear').addEventListener('click',()=>{if(!busy&&window.confirm('Remove your saved pilot feedback?'))submit({action:'clear'});});
$('refresh').addEventListener('click',async()=>{if(busy)return;lock(true);await summary();lock(false);});
select.addEventListener('change',load);
async function start(){
 try{
  const {workspaces}=await customerWorkspaces(),owners=workspaces.filter(w=>w.role==='owner');
  for(const w of owners)select.add(new Option(w.name,w.id));
  if(owners.length){$('owner').hidden=false;await load();}
  else status('Only business owners can submit pilot feedback.');
  await summary();
 }catch(e){status(e.status===401?'Sign in to your customer account first.':'Pilot feedback is unavailable.');}
}
start();
