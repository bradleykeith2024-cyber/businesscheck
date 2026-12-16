import {customerRequest} from './customer-api.js';
import {bookingLocalToEpoch,bookingDayKey,bookingRangeLabel} from './booking-calendar-time.js';
export function mountBookingManager(root,workspace){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const button=text=>{const n=el('button',text);n.type='button';return n;};
 const field=(label,input)=>{const l=el('label',label);l.style.display='block';l.style.margin='10px 0';input.style.display='block';input.style.width='100%';input.style.boxSizing='border-box';l.append(input);return l;};
 const api=(action,body)=>customerRequest('online-booking?'+new URLSearchParams({workspace,...(action?{action}:{})}),action?{method:'POST',body}:undefined);
 const panel=el('details'),body=el('section');panel.append(el('summary','Online booking & calendar'),body);root.replaceChildren(panel);
 const notice=el('p'),refresh=button('Refresh calendar'),link=el('a'),counts=el('p');notice.setAttribute('role','status');link.hidden=true;link.target='_blank';link.rel='noopener noreferrer';
 const config=el('details');config.append(el('summary','Booking settings'));
 const settingsForm=el('form'),zone=el('input'),publish=el('input'),save=el('button','Save booking settings');zone.required=true;zone.maxLength=80;zone.placeholder='America/New_York';publish.type='checkbox';save.type='submit';
 const pubLabel=el('label');pubLabel.append(publish,document.createTextNode(' Accept online appointment requests'));
 settingsForm.append(field('Business time zone (e.g. America/New_York)',zone),pubLabel,el('p','Requires a published quote page and platform booking activation. Requests require your approval.'),save);config.append(settingsForm);
 const availability=el('details');availability.append(el('summary','Add availability'));
 const slotForm=el('form'),service=el('input'),start=el('input'),duration=el('select'),create=el('button','Add available appointment'),preview=el('p');
 service.maxLength=120;service.required=true;start.type='datetime-local';start.required=true;create.type='submit';
 for(const minutes of [15,30,45,60,90,120,180,240,360,480])duration.add(new Option(minutes+' minutes',String(minutes)));duration.value='60';
 slotForm.append(field('Service or appointment type',service),field('Start date and time in saved business time zone',start),field('Appointment duration',duration),preview,create);availability.append(slotForm);
 const dateFilter=el('input'),clearDate=button('Show all dates');dateFilter.type='date';
 const slotList=el('div'),requestList=el('div'),statusFilter=el('select');statusFilter.add(new Option('All requests',''));for(const value of ['pending','confirmed','declined','cancelled','completed'])statusFilter.add(new Option(value[0].toUpperCase()+value.slice(1),value));
 body.append(counts,notice,refresh,link,config,availability,el('h3','Appointment calendar'),field('Filter by business date',dateFilter),clearDate,slotList,el('h3','Customer appointment requests'),field('Request status',statusFilter),requestList);
 let data=null,busy=false,loaded=false,settingsDirty=false;
 const live=()=>root.isConnected;
 const allowed=()=>!busy&&loaded&&live();
 function controls(){
  refresh.disabled=busy;
  for(const control of [zone,publish,save,service,start,duration,create,dateFilter,clearDate,statusFilter])control.disabled=busy||!loaded;
  if(data&&(!data.publicBookingEnabled||!data.page?.enabled)&&!publish.checked)publish.disabled=true;
  create.disabled=busy||!loaded||settingsDirty;
  for(const b of [...slotList.querySelectorAll('button'),...requestList.querySelectorAll('button')])b.disabled=busy||!loaded;
 }
 function displayPreview(){
  if(!data||!start.value){preview.textContent='';return;}
  try{const epoch=bookingLocalToEpoch(start.value,data.settings.timezone);preview.textContent=bookingRangeLabel(epoch,epoch+Number(duration.value)*60,data.settings.timezone);}catch(error){preview.textContent=error.message;}
 }
 function item(title,detail){
  const article=el('article');article.style.cssText='border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin:8px 0;overflow-wrap:anywhere;';article.append(el('h4',title),el('p',detail));return article;
 }
 function render(){
  if(!data)return;
  const timezone=data.settings.timezone,now=Math.floor(Date.now()/1000);
  link.hidden=true;link.removeAttribute('href');
  if(data.publicBookingEnabled&&data.settings.enabled===1&&data.page?.enabled===1&&/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(data.page.slug)){link.href='/book/'+data.page.slug;link.textContent='Open public booking page';link.hidden=false;}
  const slots=data.slots.filter(s=>s.active===1||s.occupied===1),pending=data.requests.filter(r=>r.status==='pending');
  counts.textContent=(data.truncated?'Loaded results (limited): ':'')+pending.length+' pending request(s) · '+slots.filter(s=>!s.occupied&&s.active===1&&s.starts_at>=now+900).length+' available upcoming slot(s) · '+timezone;
  slotList.replaceChildren();requestList.replaceChildren();let previousDay='';
  for(const slot of slots){
   const day=bookingDayKey(slot.starts_at,timezone);if(dateFilter.value&&day!==dateFilter.value)continue;
   if(day!==previousDay){slotList.append(el('h4',day));previousDay=day;}
   const article=item(slot.service,bookingRangeLabel(slot.starts_at,slot.ends_at,timezone));
   article.append(el('p',slot.occupied?'Reserved':slot.active&&slot.starts_at>=now+900?'Available':'Closed to new requests'));
   if(slot.active&&!slot.occupied){const withdraw=button('Remove availability');withdraw.onclick=()=>{if(allowed()&&confirm('Remove this unreserved appointment time?'))void mutate('withdraw',{id:slot.id,revision:slot.revision});};article.append(withdraw);}
   slotList.append(article);
  }
  if(!slotList.children.length)slotList.append(el('p','No upcoming appointment slots for this date.'));
  for(const req of data.requests){
   if(statusFilter.value&&req.status!==statusFilter.value)continue;
   if(dateFilter.value&&bookingDayKey(req.starts_at,timezone)!==dateFilter.value)continue;
   const article=item(req.name,req.service+' · '+bookingRangeLabel(req.starts_at,req.ends_at,timezone));article.append(el('p','Status: '+req.status),el('p','Preferred contact: '+req.preferred_contact));
   if(/^\+[1-9]\d{6,14}$/.test(req.phone??'')){const call=el('a',req.phone);call.href='tel:'+req.phone;article.append(call);}
   if(req.email)article.append(el('p',req.email));
   if(req.details){const details=el('p',req.details);details.style.whiteSpace='pre-wrap';article.append(details);}
   const decisions=req.status==='pending'?(req.starts_at>now?['confirmed','declined']:['declined']):req.status==='confirmed'?(req.ends_at<=now?['completed','cancelled']:['cancelled']):[];
   for(const decision of decisions){
    const action=button(({confirmed:'Confirm appointment',declined:'Decline request',cancelled:'Cancel appointment',completed:'Mark completed'})[decision]);
    action.onclick=()=>{if(allowed()&&confirm('Mark this appointment '+decision+'? You must contact the customer directly; no message is sent automatically.'))void mutate('decision',{id:req.id,revision:req.revision,status:decision});};article.append(action);
   }
   requestList.append(article);
  }
  if(!requestList.children.length)requestList.append(el('p','No matching appointment requests.'));
  displayPreview();controls();
 }
 async function load(resetSettings=false){
  const next=await api();if(!live())return;
  if(!next.settings||!Array.isArray(next.slots)||!Array.isArray(next.requests))throw Error('Invalid calendar response');
  data=next;loaded=true;
  if(resetSettings||!settingsDirty){zone.value=data.settings.timezone;publish.checked=data.settings.enabled===1;settingsDirty=false;}
  render();
 }
 function errorText(error){return error.status===409?'Calendar changed, appointment overlaps, or a required setting is missing. Refresh and retry.':error.status===503?'Booking is unavailable or not configured.':'Unable to save or load booking information.';}
 async function refreshCalendar(){
  if(busy||!live())return;
  if(settingsDirty&&!confirm('Discard unsaved booking settings?'))return;
  busy=true;controls();notice.textContent='Loading calendar…';
  try{await load(true);if(live())notice.textContent='Calendar up to date.';}catch(error){if(live()){loaded=false;notice.textContent=errorText(error);}}
  finally{busy=false;if(live())controls();}
 }
 async function mutate(action,payload){
  if(!allowed())return;busy=true;controls();notice.textContent='Saving…';
  try{await api(action,payload);if(!live())return;if(action==='settings')settingsDirty=false;if(action==='slot'){service.value='';start.value='';}try{await load(action==='settings');if(live())notice.textContent='Saved. Appointment decisions must be communicated to customers directly.';}catch{if(live()){loaded=false;notice.textContent='Saved, but calendar refresh failed. Refresh before making more changes.';}}}
  catch(error){if(live()){notice.textContent=errorText(error);if(error.status===409)loaded=false;}}
  finally{busy=false;if(live())controls();}
 }
 settingsForm.oninput=()=>{settingsDirty=true;controls();};
 settingsForm.onsubmit=event=>{event.preventDefault();if(!allowed())return;try{new Intl.DateTimeFormat('en-US',{timeZone:zone.value.trim()});}catch{notice.textContent='Enter a valid time zone.';return;}if(publish.checked&&!confirm('Publish available appointment times and accept requests?'))return;void mutate('settings',{timezone:zone.value.trim(),enabled:publish.checked,revision:data.settings.revision});};
 slotForm.onsubmit=event=>{event.preventDefault();if(!allowed()||settingsDirty)return;try{const startsAt=bookingLocalToEpoch(start.value,data.settings.timezone);const endsAt=startsAt+Number(duration.value)*60;void mutate('slot',{service:service.value.trim(),startsAt,endsAt});}catch(error){notice.textContent=error.message;}};
 start.oninput=displayPreview;duration.onchange=displayPreview;dateFilter.onchange=render;statusFilter.onchange=render;clearDate.onclick=()=>{dateFilter.value='';render();};
 refresh.onclick=refreshCalendar;panel.ontoggle=()=>{if(panel.open&&!loaded&&!busy)void refreshCalendar();};controls();
}
