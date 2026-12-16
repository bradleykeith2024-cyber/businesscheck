import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const labels={subscriptions:'Subscription checkouts',tips:'Tip checkouts',refunds:'Refund requests',cancelledSubscriptions:'Cancelled subscriptions held for review',disputes:'Recorded disputes'};
const descriptions={subscriptions:'Verify the original checkout session and provider payment state before any recovery action.',tips:'Verify the original one-time tip session; tips must never change subscription access.',refunds:'Review eligibility, approval and provider refund status separately.',cancelledSubscriptions:'Review the verified paid period and any unresolved refund or cancellation hold.',disputes:'Inspect recorded disputes against the provider dashboard. This queue is not a complete provider dispute feed.'};
const fields={id:'Record reference',dispute_id:'Provider dispute',due_at:'Evidence deadline',observed_at:'Last observed',workspace_id:'Workspace reference',account_id:'Account reference',amount_minor:'Amount',gross_minor:'Amount',state:'Local state',status:'Local status',provider_session_id:'Provider session',provider_payment_id:'Provider payment',provider_subscription_id:'Provider subscription',created_at:'Created',updated_at:'Updated',period_end:'Paid through',reason_category:'Reason category',plan_key:'Plan',purpose:'Purpose',currency:'Currency'};
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
let busy=false,model=null,filter='';
function el(tag,value){const n=document.createElement(tag);n.textContent=value;return n;}
function status(s){$('status').textContent=s;}
function date(v){const d=new Date(typeof v==='number'?v*1000:v);return v!=null&&!Number.isNaN(d.valueOf())?d.toLocaleString():'Not recorded';}
function value(key,v,record){
 if(v==null)return 'Not recorded';
 if(['created_at','updated_at','period_end','due_at','observed_at'].includes(key))return date(v);
 if(['amount_minor','gross_minor'].includes(key)){
  if(!Number.isSafeInteger(v))return 'Amount unavailable';
  const currency=record.currency??'USD';
  try{return new Intl.NumberFormat('en-US',{style:'currency',currency}).format(v/100);}catch{return 'Amount unavailable';}
 }
 return String(v);
}
function render(){
 $('dashboard').hidden=!model;
 $('summary').replaceChildren();$('queues').replaceChildren();$('observed').textContent='';
 for(const e of document.querySelectorAll('#filter-form input,#filter-form select,#filter-form button'))e.disabled=busy;
 if(!model)return;
 $('observed').textContent='Database snapshot: '+date(model.observedAt)+(filter?' · Filtered by workspace '+filter:'');
 for(const [key,label] of Object.entries(labels)){
  const queue=model.queues[key];
  const tile=document.createElement('div');
  tile.append(el('strong',String(queue.records.length)+(queue.truncated?'+':'')),el('span',label));$('summary').append(tile);
  if($('category').value!=='all'&&$('category').value!==key)continue;
  const section=document.createElement('section');section.append(el('h2',label),el('p',descriptions[key]));
  if(queue.truncated)section.append(el('p','Showing first 100 records. Narrow the workspace filter for additional results.'));
  for(const record of queue.records){
   const article=document.createElement('article');
   article.append(el('h3',record.state??record.status??'Review required'));
   for(const [field,title] of Object.entries(fields)){
    if(!Object.hasOwn(record,field))continue;
    const p=document.createElement('p');p.className='ref';
    p.append(el('strong',title+': '),document.createTextNode(value(field,record[field],record)));article.append(p);
   }
   section.append(article);
  }
  if(!queue.records.length)section.append(el('p','No matching local records.'));
  $('queues').append(section);
 }
}
async function refresh(){
 if(busy)return;busy=true;model=null;render();status('Loading authorized staging records…');
 try{
  const data=await customerRequest('reconciliation-sandbox'+(filter?'?'+new URLSearchParams({workspace:filter}):''));
  if(data.testMode!==true||data.readOnly!==true||data.providerStateVerified!==false||!data.queues||!Object.keys(labels).every(k=>Array.isArray(data.queues[k]?.records)))throw Error('Invalid response');
  model=data;status('Read-only reconciliation records loaded. Remote provider state has not been verified.');
 }catch(e){model=null;status(e.status===401?'Sign in with a staging administrator account.':e.status===403?'Administrator access required.':'Reconciliation dashboard unavailable.');}
 finally{busy=false;render();}
}
$('filter-form').addEventListener('submit',e=>{e.preventDefault();const v=$('workspace').value.trim();if(v&&!valid(v)){status('Enter a valid workspace reference.');return;}filter=v;refresh();});
$('category').addEventListener('change',render);
$('clear').addEventListener('click',()=>{if(busy)return;filter='';$('workspace').value='';$('category').value='all';refresh();});
refresh();
