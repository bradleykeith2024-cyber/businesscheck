import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const labels={subscriptions:'Subscription checkouts',tips:'Tip checkouts',refunds:'Refund requests',cancelledSubscriptions:'Cancelled subscriptions held for review',disputes:'Recorded disputes'};
const descriptions={subscriptions:'Verify the original checkout session and provider payment state before any recovery action.',tips:'Verify the original one-time tip session; tips must never change subscription access.',refunds:'Review eligibility, approval and provider refund status separately.',cancelledSubscriptions:'Review the verified paid period and any unresolved refund or cancellation hold.',disputes:'Inspect recorded disputes against the provider dashboard. This queue is not a complete provider dispute feed.'};
const fields={id:'Record reference',dispute_id:'Provider dispute',due_at:'Evidence deadline',observed_at:'Last observed',workspace_id:'Workspace reference',account_id:'Account reference',amount_minor:'Amount',gross_minor:'Amount',state:'Local state',status:'Local status',provider_session_id:'Provider session',provider_payment_id:'Provider payment',provider_subscription_id:'Provider subscription',created_at:'Created',updated_at:'Updated',period_end:'Paid through',reason_category:'Reason category',plan_key:'Plan',purpose:'Purpose',currency:'Currency'};
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
let busy=false,model=null,filter='',inspectionBusy=false,inspections=new Map();
const assessmentLabels={not_unresolved:'This checkout is no longer unresolved. Refresh the queue.',manual_review_missing_session:'No verified session reference. Manual investigation required.',provider_unavailable:'Provider unavailable; keep the reservation.',provider_identity_or_amount_mismatch:'Session identity or amount mismatch. Manual review required.',local_state_changed:'Local state changed during inspection. Refresh the queue.',expired_unpaid_observed:'Expired and unpaid session observed. Reservation remains unchanged.',paid_reconciliation_required:'Payment reported paid. Reconcile verified payment before granting access.',checkout_still_open:'Checkout remains open; preserve reservation.',manual_review_required:'Manual review required; preserve reservation.'};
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
 for(const e of document.querySelectorAll('#filter-form input,#filter-form select,#filter-form button'))e.disabled=busy||inspectionBusy;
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
   if((key==='subscriptions'||key==='tips')&&valid(record.id)){
    const kind=key==='subscriptions'?'subscription':'tip',inspectionKey=kind+':'+record.id;
    const button=el('button','Inspect test checkout');button.type='button';button.disabled=busy||inspectionBusy;
    button.addEventListener('click',()=>inspect(kind,record.id,record.workspace_id));
    article.append(button);
    const result=inspections.get(inspectionKey);
    if(result){
     const box=document.createElement('div');box.className='inspection';box.setAttribute('role','status');
     box.append(el('strong',result.error?'Inspection unavailable':result.providerVerified?'Matching provider session observed':'Provider session not verified'),el('p',result.error??assessmentLabels[result.assessment]??'Manual review required.'));
     if(!result.error){
      box.append(el('p','Checked: '+date(result.checkedAt)),el('p','Local state: '+result.localState));
      if(result.providerVerified)box.append(el('p','Provider checkout: '+result.providerStatus+' · Payment: '+result.paymentStatus),el('p','Session expiry: '+date(result.expiresAt)));
     }
     box.append(el('p','Read-only inspection. No reservations, payments or entitlements were changed.'));
     if(model.recoveryEnabled===true&&result.providerVerified===true&&result.assessment==='expired_unpaid_observed'&&result.localState==='open'){
      const recoverButton=el('button','Release verified expired reservation');recoverButton.type='button';recoverButton.disabled=busy||inspectionBusy;
      recoverButton.addEventListener('click',()=>recover(kind,record.id));box.append(recoverButton);
     }
     article.append(box);
    }
   }
   section.append(article);
  }
  if(!queue.records.length)section.append(el('p','No matching local records.'));
  $('queues').append(section);
 }
}
async function inspect(kind,attemptId,workspace){
 if(busy||inspectionBusy||!model||!valid(attemptId)||!['subscription','tip'].includes(kind))return;
 const key=kind+':'+attemptId;inspectionBusy=true;inspections.delete(key);render();status('Inspecting stored test checkout…');
 try{
  const data=await customerRequest('reconciliation-sandbox?'+new URLSearchParams({kind,attempt:attemptId}));
  const result=data.inspection;
  if(data.testMode!==true||result?.readOnly!==true||result.kind!==kind||result.attemptId!==attemptId||result.workspace!==workspace||typeof result.providerVerified!=='boolean'||!Object.hasOwn(assessmentLabels,result.assessment))throw Error('Invalid inspection response');
  inspections.set(key,result);status('Inspection completed. No payment records were changed.');
 }catch(e){
  if(e.status===401||e.status===403){model=null;inspections.clear();status('Administrator access required.');}
  else{inspections.set(key,{error:'Inspection is unavailable or disabled. Keep the reservation and review manually.'});status('Unable to verify the stored checkout.');}
 }finally{inspectionBusy=false;render();}
}
async function recover(kind,attemptId){
 if(busy||inspectionBusy||model?.recoveryEnabled!==true)return;
 const key=kind+':'+attemptId,result=inspections.get(key);
 if(!result?.providerVerified||result.assessment!=='expired_unpaid_observed'||result.localState!=='open')return;
 if(!window.confirm('Reverify this expired unpaid test checkout and release its local reservation? No payment will be created or refunded.'))return;
 inspectionBusy=true;render();status('Reverifying test checkout before recovery…');
 try{
  const response=await customerRequest('reconciliation-sandbox',{method:'POST',body:{action:'recover_expired',kind,attemptId,confirm:true}});
  if(response.testMode!==true||response.recovered!==true||response.charged!==false||response.entitlementsChanged!==false)throw Error('Invalid recovery response');
  inspectionBusy=false;await refresh();
  if(model)status('Expired test reservation released and audited. No payment or entitlement changed.');
 }catch(e){
  inspections.delete(key);
  if(e.status===401||e.status===403){model=null;inspections.clear();status('Administrator access required.');}
  else{model=null;inspections.clear();status('Recovery could not be confirmed. Refresh or reload and review before retrying.');}
 }finally{inspectionBusy=false;render();}
}
async function refresh(){
 if(busy||inspectionBusy)return;busy=true;model=null;inspections.clear();render();status('Loading authorized staging records…');
 try{
  const data=await customerRequest('reconciliation-sandbox'+(filter?'?'+new URLSearchParams({workspace:filter}):''));
  if(data.testMode!==true||data.readOnly!==true||data.providerStateVerified!==false||!data.queues||!Object.keys(labels).every(k=>Array.isArray(data.queues[k]?.records)))throw Error('Invalid response');
  model=data;status('Read-only reconciliation records loaded. Remote provider state has not been verified.');
 }catch(e){model=null;status(e.status===401?'Sign in with a staging administrator account.':e.status===403?'Administrator access required.':'Reconciliation dashboard unavailable.');}
 finally{busy=false;render();}
}
$('filter-form').addEventListener('submit',e=>{e.preventDefault();const v=$('workspace').value.trim();if(v&&!valid(v)){status('Enter a valid workspace reference.');return;}filter=v;refresh();});
$('category').addEventListener('change',render);
$('clear').addEventListener('click',()=>{if(busy||inspectionBusy)return;filter='';$('workspace').value='';$('category').value='all';refresh();});
refresh();
