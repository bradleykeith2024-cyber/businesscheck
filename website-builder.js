import {emptyWebsite,normalizeWebsite,buildWebsiteHtml,websiteExportChecklist} from './website-builder-core.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
function button(label,click){const b=el('button',label,'bc-growth-btn');b.type='button';b.onclick=click;return b;}
export function mountWebsiteBuilder(root,{load,save,profile={},example=false}){
 root.classList.add('bc-growth-tool');
 const heading=el('h2','Website Builder'),desc=el('p','Choose one of three responsive layouts, add your branding and services, then preview your public contact buttons. Download the HTML to host it yourself; nothing is published or sent automatically.','bc-growth-note');
 const instructions=el('div',undefined,'bc-growth-card'),checklist=el('p',undefined,'bc-growth-note');instructions.append(el('h3','Before sharing your website'),checklist,el('p','Review your services, service area and public contact details; test the downloaded file on a phone. Choose hosting yourself only after approval. To take a hosted file offline, remove it through your host. BusinessCheck does not host this export, collect form submissions, or publish it.'));const form=el('form',undefined,'bc-growth-form'),fields={},preview=el('iframe'),status=el('p',undefined,'bc-growth-note'),validation=el('p',undefined,'bc-growth-note');
 preview.setAttribute('sandbox','');preview.title='Website live preview';preview.className='bc-website-preview';preview.hidden=true;status.setAttribute('role','status');validation.setAttribute('aria-live','polite');
 let ready=false,busy=false,revision,disposed=false;
 const active=()=>!disposed&&root.isConnected;
 for(const [key,label,type,max] of [['name','Business name','text',120],['headline','Main website headline','text',180],['area','Service area','text',150],['description','About your business','textarea',800],['services','Services (one per line, up to eight)','textarea',968],['phone','Public business phone','tel',60],['email','Public business email','email',254],['theme','Color theme','select',0],['layout','Website layout','select',0]]){
  const wrap=el('label',label),input=el(type==='textarea'?'textarea':type==='select'?'select':'input');
  if(input.tagName==='INPUT')input.type=type;if(max)input.maxLength=max;
  if(type==='textarea')input.rows=key==='services'?5:4;
  if(type==='select')input.setAttribute('aria-label',label);
  if(type==='select')for(const [value,name] of (key==='theme'?[['blue','Professional blue'],['green','Fresh green'],['charcoal','Modern charcoal']]:[['classic','Classic service business'],['services','Service-first'],['local','Local specialist']]))input.add(new Option(name,value));
  wrap.append(input);form.append(wrap);fields[key]=input;
 }
 function fill(d){const normalized=normalizeWebsite(d);for(const [k,input] of Object.entries(fields))input.value=k==='services'?normalized.services.join('\n'):normalized[k];render();}
 function values(){return {version:1,...Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,k==='services'?input.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):input.value]))};}
 const saveButton=button('Save website draft',async()=>{
  if(!ready||busy)return;
  let value;try{value=normalizeWebsite(values());}catch(e){status.textContent=e.message;return;}
  busy=true;render();
  try{const result=await save(value,revision);if(!active())return;revision=result.revision;status.textContent='Website draft saved privately.';fill(value);}
  catch{if(active()){ready=false;status.textContent='Save could not be confirmed. Reload this website builder to avoid overwriting changes.';}}
  finally{busy=false;if(active())render();}
 });
 const exportButton=button('Download website HTML',()=>{
  if(!ready||busy)return;
  try{
   const html=buildWebsiteHtml(values());if(!confirm('Download a static website with the entered public business contact details? Review it locally first. No website will be published and no leads will be collected.'))return;const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),link=el('a');
   link.href=url;link.download='index.html';root.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);status.textContent='HTML prepared for download. Review your contact information and host the file only when you are ready.';
  }catch(e){status.textContent=e.message;}
 });
 const exampleButton=button('Load fictional example',()=>{if(ready&&!busy&&confirm('Replace the form with a fictional example? Your saved draft will not change until you save.'))fill({...emptyWebsite(),name:'Brightside Home Services',headline:'Dependable help for the place you call home.',area:'Your local community',description:'Friendly, practical home maintenance and seasonal cleanups. Tell us what you need and we’ll discuss the best next step.',services:['Home maintenance','Seasonal cleanup','Small repairs'],phone:'202-555-0100',theme:'green'});});
 const controls=el('div',undefined,'bc-growth-actions');controls.append(saveButton,exportButton);if(example)controls.append(exampleButton);
 form.onsubmit=e=>e.preventDefault();form.append(controls);
 function render(){
  for(const input of Object.values(fields))input.disabled=!ready||busy;
  saveButton.disabled=exampleButton.disabled=!ready||busy;exportButton.disabled=true;
  if(!ready){preview.hidden=true;return;}
  try{const checks=websiteExportChecklist(values());checklist.textContent=(checks.contentReady?'Required content ready.':'Complete the required content.')+' '+(checks.serviceAreaPresent?'Service area entered.':'Add a service area if customers need to know where you work.')+' '+(checks.publicContactPresent?'Public contact supplied; verify it before sharing.':'Add a public phone or email.');}catch(e){checklist.textContent='Check your draft details.';validation.textContent=e.message;saveButton.disabled=true;preview.hidden=true;return;}
  try{const html=buildWebsiteHtml(values(),{preview:true});if(preview.srcdoc!==html)preview.srcdoc=html;preview.hidden=false;validation.textContent='Preview ready. Contact buttons are inactive in preview; the downloaded HTML uses your public phone and email.';exportButton.disabled=busy;}
  catch(e){validation.textContent=e.message;preview.hidden=true;}
 }
 for(const input of Object.values(fields))input.addEventListener('input',render);
 root.replaceChildren(heading,desc,form,status,instructions,el('h3','Live website preview'),validation,preview);
 status.textContent='Loading website draft…';render();
 void (async()=>{try{const saved=await load();if(!active())return;revision=saved.revision;ready=true;const draft=saved.state;if(example&&!draft.name&&profile.name)draft.name=String(profile.name).slice(0,120);fill(draft);status.textContent='Ready to edit. Save the draft when you want to keep your changes.';}catch{if(active())status.textContent='Unable to verify saved draft. Reload before editing.';}})();
 return {dispose(){disposed=true;}};
}
