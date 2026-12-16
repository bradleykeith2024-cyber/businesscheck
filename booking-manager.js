import {buildBookingCalendar,googleBookingCalendarLink} from './booking-calendar-export.js';
import {bookingContactTasks,bookingContactDraft} from './booking-contact.js';
import {recurringBookingSlots} from './booking-recurrence.js';
import {customerRequest} from './customer-api.js';
import {mountBookingEmailSettings} from './booking-email-manager.js';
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
 const repeat=el('details'),repeatForm=el('form'),weeks=el('input'),repeatSave=el('button','Create recurring slots'),repeatPreview=el('p'),repeatResult=el('div'),days=[];
 repeat.append(el('summary','Repeat availability weekly'));weeks.type='number';weeks.min='1';weeks.max='12';weeks.value='4';weeks.required=true;repeatSave.type='submit';
 repeatForm.append(el('p','Use the service, start date/time and duration above. Select weekdays and repeat for up to 12 weeks. Existing appointments are not changed.'));
 for(const [i,name] of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].entries()){const check=el('input'),label=el('label');check.type='checkbox';check.checked=i>=1&&i<=5;days.push(check);label.append(check,document.createTextNode(' '+name+' '));repeatForm.append(label);}
 repeatForm.append(field('Number of weeks',weeks),repeatPreview,repeatSave,repeatResult);repeat.append(repeatForm);availability.append(repeat);
 const exportPanel=el('details'),exportAll=button('Download upcoming confirmed appointments (.ics)'),includeService=el('input'),exportFeedback=el('p');
 includeService.type='checkbox';exportFeedback.setAttribute('role','status');const exportLabel=el('label');exportLabel.append(includeService,document.createTextNode(' Include service type in event titles'));
 exportPanel.append(el('summary','Calendar export & integrations'),el('p','Download an iCalendar file for Outlook, Apple Calendar or Google Calendar. Only confirmed appointments are exported. Names, phone numbers, emails and customer notes are excluded. Imports are snapshots; later cancellations or changes must be updated separately.'),exportLabel,exportAll,exportFeedback);
 const dateFilter=el('input'),clearDate=button('Show all dates');dateFilter.type='date';
 const slotList=el('div'),requestList=el('div'),statusFilter=el('select');statusFilter.add(new Option('All requests',''));for(const value of ['pending','confirmed','declined','cancelled','completed'])statusFilter.add(new Option(value[0].toUpperCase()+value.slice(1),value));
 const emailPanel=el('div');mountBookingEmailSettings(emailPanel,workspace);
 body.append(counts,notice,refresh,link,config,availability,exportPanel,emailPanel,el('h3','Appointment calendar'),field('Filter by business date',dateFilter),clearDate,slotList,el('h3','Customer appointment requests'),field('Request status',statusFilter),requestList);
 let data=null,busy=false,loaded=false,settingsDirty=false;
 const live=()=>root.isConnected;
 const allowed=()=>!busy&&loaded&&live();
 function controls(){
  refresh.disabled=busy;exportAll.disabled=busy||!loaded;includeService.disabled=busy||!loaded;
  for(const control of [zone,publish,save,service,start,duration,create,dateFilter,clearDate,statusFilter])control.disabled=busy||!loaded;
  if(data&&(!data.publicBookingEnabled||!data.page?.enabled)&&!publish.checked)publish.disabled=true;
  create.disabled=busy||!loaded||settingsDirty;for(const control of [weeks,repeatSave,...days])control.disabled=busy||!loaded||settingsDirty;
  for(const b of [...slotList.querySelectorAll('button'),...requestList.querySelectorAll('button')])b.disabled=busy||!loaded;
 }
 function exportAppointments(appointments){
  if(!allowed())return;
  if(!appointments.length){exportFeedback.textContent='No upcoming confirmed appointments to export.';return;}
  try{
   const text=buildBookingCalendar(appointments,{includeService:includeService.checked});
   const objectUrl=URL.createObjectURL(new Blob([text],{type:'text/calendar;charset=utf-8'}));
   const a=el('a');a.href=objectUrl;a.download='businesscheck-appointments.ics';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
   exportFeedback.textContent=appointments.length+' confirmed appointment(s) exported. Import the file into your calendar.';
  }catch{exportFeedback.textContent='Unable to export appointments.';}
 }
 exportAll.onclick=()=>{if(!allowed())return;if(data.truncated&&!confirm('Only the currently loaded appointments can be exported. Continue?'))return;exportAppointments(data.requests.filter(r=>r.status==='confirmed'&&r.ends_at>Math.floor(Date.now()/1000)));};
 function displayPreview(){
  if(!data||!start.value){preview.textContent='';return;}
  try{const epoch=bookingLocalToEpoch(start.value,data.settings.timezone);preview.textContent=bookingRangeLabel(epoch,epoch+Number(duration.value)*60,data.settings.timezone);}catch(error){preview.textContent=error.message;}
 }
 function recurringInput(){return {start:start.value,timezone:data.settings.timezone,duration:Number(duration.value),service:service.value.trim(),weeks:Number(weeks.value),weekdays:days.flatMap((check,i)=>check.checked?[i]:[]),revision:data.settings.revision};}
 function previewRepeat(){if(!data)return;try{const plan=recurringBookingSlots(recurringInput());repeatPreview.textContent=plan.slots.length+' proposed slot(s); '+plan.skipped.length+' invalid local time(s). Overlaps are checked on save.';}catch(error){repeatPreview.textContent=error.message;}}
 repeatForm.oninput=previewRepeat;
 repeatForm.onsubmit=async event=>{
  event.preventDefault();if(!allowed()||settingsDirty)return;let payload;
  try{payload=recurringInput();const plan=recurringBookingSlots(payload);if(!plan.slots.length)throw Error('No valid slots.');if(!confirm('Create up to '+plan.slots.length+' recurring slots? Conflicts will be skipped.'))return;}catch(error){repeatPreview.textContent=error.message;return;}
  busy=true;controls();repeatResult.replaceChildren();notice.textContent='Creating recurring slots…';
  try{const result=await api('recurring',payload);if(!live())return;repeatResult.append(el('p',result.added+' slot(s) added; '+result.skipped.length+' skipped.'));
   for(const skipped of result.skipped){const when=skipped.local??(Number.isFinite(skipped.startsAt)?bookingRangeLabel(skipped.startsAt,skipped.startsAt+payload.duration*60,payload.timezone):'Unknown time');repeatResult.append(el('p',when+' — '+skipped.reason));}
   try{await load();if(live())notice.textContent='Recurring availability processed.';}catch{if(live()){loaded=false;notice.textContent='Availability processed but refresh failed. Reload the calendar.';}}
  }catch(error){if(live()){notice.textContent=errorText(error);if(error.status===409)loaded=false;}}
  finally{busy=false;if(live())controls();}
 };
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
   if(req.status==='confirmed'&&req.ends_at>now){
    const exportOne=button('Download calendar event'),google=button('Add to Google Calendar');
    exportOne.onclick=()=>exportAppointments([req]);
    google.onclick=()=>{if(!allowed())return;try{window.open(googleBookingCalendarLink(req,{includeService:includeService.checked}),'_blank','noopener,noreferrer');}catch{notice.textContent='Unable to open Google Calendar.';}};
    article.append(exportOne,google);
   }
   const tasks=bookingContactTasks(req,now);
   if(tasks.length){
    const contactPanel=el('details');contactPanel.append(el('summary','Customer confirmations & reminders'));
    for(const task of tasks){
     const name=({confirmation:'Appointment confirmation',reminder:'24-hour reminder',decline:'Decline message',cancellation:'Cancellation message'})[task.kind];
     contactPanel.append(el('h4',name));
     if(task.recorded!==null){contactPanel.append(el('p','Contact recorded: '+new Date(task.recorded*1000).toLocaleString()));continue;}
     const automaticKind=task.kind==='confirmation'||task.kind==='reminder';
     const attempt=automaticKind?req.email_attempts?.[task.kind]:null;
     if(automaticKind&&!data.emailHistoryAvailable){contactPanel.append(el('p','Automatic email history is unavailable. Verify contact history before sending manually.'));continue;}
     if(attempt){
      const states={accepted:'The email provider accepted this message. Delivery is not verified; check before contacting again.',sending:'An automatic message is processing. Do not send another message.',uncertain:'Automatic delivery outcome is unknown. Verify with the email provider before contacting again.',failed:'The email provider rejected the message. Review before sending manually.',skipped:'Automatic sending was skipped. Review before sending manually.'};
      contactPanel.append(el('p',states[attempt.state]??'Unknown email status. Verify delivery before contacting again.'));
      if(!['failed','skipped'].includes(attempt.state))continue;
     }
     const draft=el('textarea'),copy=button('Copy message'),record=button('Record completed contact'),feedback=el('p');draft.rows=4;draft.style.width='100%';draft.value=bookingContactDraft(req,task.kind,timezone,now);draft.setAttribute('aria-label',name+' draft');feedback.setAttribute('role','status');
     copy.onclick=async()=>{if(!allowed())return;
      if(automaticKind){
       try{
        const fresh=await api();if(!live()||!allowed())return;
        const current=fresh.requests?.find(r=>r.id===req.id),latest=current?.email_attempts?.[task.kind];
        if(!fresh.emailHistoryAvailable||!current||current.revision!==req.revision||current[task.kind+'_recorded_at']!=null||(latest&&!['failed','skipped'].includes(latest.state))){feedback.textContent='Contact history changed or could not be verified. Refresh before sending.';return;}
       }catch{if(live())feedback.textContent='Unable to verify contact history. Refresh before sending.';return;}
      }
      try{await navigator.clipboard.writeText(draft.value);feedback.textContent='Copied. Review and send using the preferred contact method.';}catch{draft.focus();draft.select();feedback.textContent='Select and copy the message manually.';}};
     record.onclick=()=>{if(allowed()&&confirm('Confirm you actually contacted this customer about '+name.toLowerCase()+'. No message will be sent by BusinessCheck.'))void mutate('contact',{id:req.id,revision:req.revision,kind:task.kind});};
     contactPanel.append(draft,copy,record,feedback);
    }
    article.append(contactPanel);
   }
   const decisions=req.status==='pending'?(req.starts_at>now?['confirmed','declined']:['declined']):req.status==='confirmed'?(req.ends_at<=now?['completed','cancelled']:['cancelled']):[];
   for(const decision of decisions){
    const action=button(({confirmed:'Confirm appointment',declined:'Decline request',cancelled:'Cancel appointment',completed:'Mark completed'})[decision]);
    action.onclick=()=>{if(allowed()&&confirm('Mark this appointment '+decision+'? Check notification settings and history. Cancellation and decline messages must be sent manually.'))void mutate('decision',{id:req.id,revision:req.revision,status:decision});};article.append(action);
   }
   requestList.append(article);
  }
  if(!requestList.children.length)requestList.append(el('p','No matching appointment requests.'));
  displayPreview();previewRepeat();controls();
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
  try{await api(action,payload);if(!live())return;if(action==='settings')settingsDirty=false;if(action==='slot'){service.value='';start.value='';}try{await load(action==='settings');if(live())notice.textContent='Saved. Check automatic email settings and history before contacting customers.';}catch{if(live()){loaded=false;notice.textContent='Saved, but calendar refresh failed. Refresh before making more changes.';}}}
  catch(error){if(live()){notice.textContent=errorText(error);if(error.status===409)loaded=false;}}
  finally{busy=false;if(live())controls();}
 }
 settingsForm.oninput=()=>{settingsDirty=true;controls();};
 settingsForm.onsubmit=event=>{event.preventDefault();if(!allowed())return;try{new Intl.DateTimeFormat('en-US',{timeZone:zone.value.trim()});}catch{notice.textContent='Enter a valid time zone.';return;}if(publish.checked&&!confirm('Publish available appointment times and accept requests?'))return;void mutate('settings',{timezone:zone.value.trim(),enabled:publish.checked,revision:data.settings.revision});};
 slotForm.onsubmit=event=>{event.preventDefault();if(!allowed()||settingsDirty)return;try{const startsAt=bookingLocalToEpoch(start.value,data.settings.timezone);const endsAt=startsAt+Number(duration.value)*60;void mutate('slot',{service:service.value.trim(),startsAt,endsAt});}catch(error){notice.textContent=error.message;}};
 start.oninput=()=>{displayPreview();previewRepeat();};duration.onchange=()=>{displayPreview();previewRepeat();};service.oninput=previewRepeat;dateFilter.onchange=render;statusFilter.onchange=render;clearDate.onclick=()=>{dateFilter.value='';render();};
 refresh.onclick=refreshCalendar;panel.ontoggle=()=>{if(panel.open&&!loaded&&!busy)void refreshCalendar();};controls();
}
