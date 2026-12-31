import {customerRequest} from './customer-api.js';
import {scanKyCommercialMonitor,formatKyMonitorAlert} from './ky-commercial-monitor-core.js';
const $=id=>document.getElementById(id);
const labels={hold:'Initial checkout holds',renewal:'Renewal releases',refund:'Refund releases',observation:'External refund observations'};
const messages={access_denied:'Sign in with an authorized platform-operator account.',rate_limited:'Rate limit reached. Wait before starting an entirely new scan.',scan_budget_reached:'Scan exceeded the safe page budget. Individual supervised review is required.',invalid_page:'The server response could not be verified. Review required.',monitor_unavailable:'Monitoring is unavailable. Review required.',invalid_scan:'Scan could not start.'};
let busy=false,generation=0;
function clear(){$('results').hidden=true;$('coverage').replaceChildren();$('issues').replaceChildren();$('alert-handoff').hidden=true;$('alert-summary').value='';}
function alert(scan){$('alert-summary').value=formatKyMonitorAlert(scan);$('alert-handoff').hidden=false;}
const item=(id,text)=>{const li=document.createElement('li');li.textContent=text;$(id).append(li);};
async function run(){
 if(busy)return;busy=true;const scan=++generation;clear();$('scan').disabled=true;$('status').textContent='Checking all monitoring categories…';
 try{
  if(location.origin!=='https://businesscheckai.com'){ $('status').textContent='Monitoring is only available on the canonical BusinessCheck AI domain.';return;}
  const r=await scanKyCommercialMonitor(body=>{
   if(scan!==generation)throw Error('Scan ended');
   return customerRequest('ky-commercial-operator',{method:'POST',body});
  });
  if(scan!==generation)return;
  alert(r);
  if(!r.complete){$('status').textContent='Incomplete scan — '+(messages[r.reason]??'Review required.');return;}
  for(const c of r.categories)item('coverage',labels[c.kind]+': '+c.checked+' checked, '+c.reviewCount+' requiring review.');
  for(const v of r.reviews)item('issues',labels[v.kind]+' — '+v.reference+' — '+v.reason.replaceAll('_',' '));
  if(!r.reviews.length)item('issues','No review items were reported in the completed scan.');
  $('results').hidden=false;$('status').textContent=r.reviews.length?'Complete scan — review required.':'Complete scan — no review items reported.';
 }catch{if(scan===generation){clear();alert(null);$('status').textContent='Incomplete scan — monitoring unavailable. Review required.';}}
 finally{if(scan===generation){busy=false;$('scan').disabled=false;}}
}
$('scan').addEventListener('click',run);
// Prevent back/forward cache from restoring private references or rendering
// a late response after the operator leaves. No browser persistence is used.
window.addEventListener('pagehide',()=>{++generation;busy=false;clear();$('scan').disabled=false;$('status').textContent='No scan has been run.';});
