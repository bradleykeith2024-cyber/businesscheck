import {customerRequest} from './customer-api.js';
export function mountLeadAutomation(root,workspace){
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const button=text=>{const b=el('button',text);b.type='button';return b;};
 const heading=el('h2','Notifications & CRM sync'),summary=el('p','Loading lead activity…'),notice=el('p'),toggle=button('Enable lead CRM sync'),bookingToggle=button('Enable booking CRM sync'),refresh=button('Refresh activity'),desktop=button('Enable desktop alerts');
 summary.setAttribute('role','status');notice.setAttribute('role','status');toggle.disabled=bookingToggle.disabled=true;
 root.replaceChildren(heading,summary,toggle,bookingToggle,refresh,desktop,notice,el('p','Checks every 60 seconds while this workspace is open and visible. Lead and booking CRM sync are independently optional and import open leads or confirmed upcoming appointments as prospective customers without overwriting existing records. Appointment status stays in the booking calendar. No emails or texts are sent. Desktop alerts, if supported, contain counts only.'));
 let enabled=false,bookingEnabled=false,ready=false,busy=false,stopped=false,last=null,desktopEnabled=false,timer;
 const api=(action)=>customerRequest('lead-automation?'+new URLSearchParams({workspace,...(action?{action}:{})}),action?{method:'POST'}:undefined);
 function controls(){toggle.disabled=busy||!ready;refresh.disabled=busy;toggle.textContent=enabled?'Disable lead CRM sync':'Enable lead CRM sync';bookingToggle.disabled=busy||!ready;bookingToggle.textContent=bookingEnabled?'Disable booking CRM sync':'Enable booking CRM sync';}
 function bookingSummary(data){return (data.pendingBookings===null||data.pendingBookings===undefined?'Booking alerts unavailable.':data.pendingBookings+' pending appointment(s) · '+data.upcomingBookings+' confirmed within 24 hours')+(data.bookingContactDue?' · '+data.bookingContactDue.confirmations+' confirmations to send · '+data.bookingContactDue.reminders+' reminders due':'');}
 function notify(data){
  if(!desktopEnabled||!last||typeof Notification==='undefined'||Notification.permission!=='granted')return;
  if(data.newCount>last.newCount||data.dueCount>last.dueCount||(Number.isInteger(data.pendingBookings)&&data.pendingBookings>(last.pendingBookings??0))||(Number.isInteger(data.upcomingBookings)&&data.upcomingBookings>(last.upcomingBookings??0))||(data.bookingContactDue&&((data.bookingContactDue.confirmations>(last.bookingContactDue?.confirmations??0))||(data.bookingContactDue.reminders>(last.bookingContactDue?.reminders??0))))){
   try{new Notification('BusinessCheck AI',{body:data.newCount+' new lead(s) and '+data.dueCount+' other follow-up(s) due. '+bookingSummary(data)});}catch{notice.textContent='Desktop alerts are unavailable on this device. In-app notifications remain available.';}
  }
 }
 async function run(action){
  if(busy||stopped||!root.isConnected)return;busy=true;controls();
  try{
   if(action){const result=await api(action);if(stopped||!root.isConnected)return;if(action.startsWith('booking-'))bookingEnabled=result.bookingEnabled===true;else enabled=result.enabled===true;root.dispatchEvent(new CustomEvent('bc:customers-synced',{bubbles:true,detail:{workspace}}));}
   const data=await api();if(stopped||!root.isConnected)return;
   enabled=data.enabled===true;bookingEnabled=data.bookingEnabled===true;ready=true;summary.textContent=data.newCount+' new lead(s) · '+data.dueCount+' other follow-up(s) due · '+bookingSummary(data);notify(data);last=data;
   if(enabled){
    const result=await api('sync');if(stopped||!root.isConnected)return;
    enabled=result.enabled===true;
    if(result.added||result.matched){root.dispatchEvent(new CustomEvent('bc:customers-synced',{bubbles:true,detail:{workspace}}));}
    notice.textContent=result.paused?'CRM sync paused at a storage limit. Review customer records.':result.added||result.matched?'CRM sync: '+result.added+' added, '+result.matched+' matched existing customers.':'CRM sync enabled. No new unmatched leads.';
   }else notice.textContent='Lead CRM sync is disabled.';
   if(bookingEnabled){
    const result=await api('booking-sync');if(stopped||!root.isConnected)return;
    bookingEnabled=result.bookingEnabled===true;
    if(result.added||result.matched)root.dispatchEvent(new CustomEvent('bc:customers-synced',{bubbles:true,detail:{workspace}}));
    notice.textContent+=' '+(result.paused?'Booking CRM sync paused at a storage limit.':result.added||result.matched?'Booking CRM: '+result.added+' added, '+result.matched+' matched.':'Booking CRM sync enabled; no unmatched appointments.');
   }else notice.textContent+=' Booking CRM sync is disabled.';
  }catch(error){if(!stopped&&root.isConnected)notice.textContent=error.status===409?'Customer records changed during sync. Will retry on the next check.':'Lead automation is unavailable. Check configuration or refresh.';}
  finally{busy=false;if(!stopped&&root.isConnected)controls();}
 }
 toggle.onclick=()=>{if(!ready||busy)return;if(!enabled&&!confirm('Automatically import open website leads into this workspace CRM? Existing customer records will not be overwritten.'))return;void run(enabled?'disable':'enable');};
 bookingToggle.onclick=()=>{if(!ready||busy)return;if(!bookingEnabled&&!confirm('Import customers from confirmed upcoming appointments into this workspace CRM? Existing records will not be overwritten.'))return;void run(bookingEnabled?'booking-disable':'booking-enable');};
 refresh.onclick=()=>void run();
 if(typeof Notification==='undefined')desktop.hidden=true;
 desktop.onclick=async()=>{
  if(desktopEnabled){desktopEnabled=false;desktop.textContent='Enable desktop alerts';return;}
  try{if(await Notification.requestPermission()!=='granted'){notice.textContent='Desktop permission was not granted.';return;}if(stopped||!root.isConnected)return;desktopEnabled=true;desktop.textContent='Disable desktop alerts';notice.textContent='Desktop alerts enabled for this open workspace.';}catch{notice.textContent='Desktop alerts not supported here.';}
 };
 const tick=()=>{if(!root.isConnected){stop();return;}if(document.visibilityState==='visible')void run();};
 function stop(){stopped=true;clearInterval(timer);document.removeEventListener('visibilitychange',tick);}
 timer=setInterval(tick,60000);document.addEventListener('visibilitychange',tick);void run();return stop;
}
