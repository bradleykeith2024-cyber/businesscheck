import {customerRequest} from './customer-api.js';
const $=id=>document.getElementById(id);
const categories={payment_fraud:'Payment fraud',account_abuse:'Account abuse',other:'Other allegation'};
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const date=v=>Number.isSafeInteger(v)&&v>=0?new Date(v*1000).toLocaleString():'Not recorded';
let busy=false,allowed=false,model=null,filter='';
function node(tag,text){const e=document.createElement(tag);e.textContent=text;return e;}
function status(s){$('status').textContent=s;}
function render(){
 $('dashboard').hidden=!allowed;
 $('reviews').replaceChildren();$('restrictions').replaceChildren();$('summary').textContent='';
 if(model){
  $('summary').textContent=model.reviews.length+' records displayed'+(model.truncated?' (limited to 100; filter by account to narrow results).':'.');
  for(const r of model.reviews){
   const a=document.createElement('article');
   const account=node('p','Account: '+r.account_id);account.className='ref';
   const evidence=node('p','Evidence reference: '+r.evidence_ref);evidence.className='ref';
   a.append(node('h3',Object.hasOwn(categories,r.category)?categories[r.category]:'Other allegation'),account,evidence,node('p','Recorded '+date(r.created_at)));
   if(r.outcome==='confirmed'||r.outcome==='dismissed'){
    a.append(node('p',(r.outcome==='confirmed'?'Confirmed — permanent restriction recorded':'Dismissed — no restriction imposed')+' · '+date(r.decided_at)));
   }else if(r.outcome==null){
    a.append(node('p','Pending evidence review'));
    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';
    label.append(check,document.createTextNode(' I independently reviewed the evidence for this case.'));
    const confirm=node('button','Confirm abuse and restrict test account'),dismiss=node('button','Dismiss allegation');
    confirm.type=dismiss.type='button';confirm.className='danger';dismiss.className='secondary';
    confirm.disabled=dismiss.disabled=true;
    check.addEventListener('change',()=>{confirm.disabled=dismiss.disabled=busy||!check.checked;});
    confirm.addEventListener('click',()=>decide(r,'confirmed',check.checked));
    dismiss.addEventListener('click',()=>decide(r,'dismissed',check.checked));
    a.append(label,confirm,dismiss);
   }
   const inspect=node('button','View account restrictions');inspect.type='button';inspect.className='secondary';
   inspect.addEventListener('click',()=>{if(!busy&&valid(r.account_id)){$('filter').value=r.account_id;filter=r.account_id;refresh();}});
   a.append(inspect);$('reviews').append(a);
  }
  if(!model.reviews.length)$('reviews').append(node('p','No review records found.'));
  if(filter){
   $('restrictions').append(node('p','Restriction history for '+filter));
   for(const r of model.restrictions){
    const a=document.createElement('article');
    const now=Math.floor(Date.now()/1000),active=r.revoked_at==null&&r.starts_at<=now&&(r.ends_at==null||r.ends_at>now);
    a.append(node('h3',r.kind==='permanent'?'Permanent restriction':'Paid membership cooldown'),node('p','Reason: '+(r.reason==='confirmed_fraud'?'Confirmed fraud or abuse':r.reason==='satisfaction_refund'?'Qualifying satisfaction refund':'Review required')),node('p',active?'Currently active':r.revoked_at!=null?'Revoked':r.starts_at>now?'Not yet effective':'Expired'),node('p','Starts '+date(r.starts_at)),node('p',r.ends_at==null?'No scheduled end':'Ends '+date(r.ends_at)));
    $('restrictions').append(a);
   }
   if(!model.restrictions.length)$('restrictions').append(node('p','No restriction records found.'));
  }else $('restrictions').append(node('p','Enter an account reference to inspect its history.'));
 }
 for(const e of document.querySelectorAll('#dashboard input,#dashboard select,#dashboard button'))if(busy)e.disabled=true;
 // Re-enable fixed controls only; review decisions remain locked until checked.
 if(!busy)for(const e of document.querySelectorAll('#create-form input,#create-form select,#create-form button,#search-form input,#search-form button,#refresh'))e.disabled=false;
}
async function refresh(message){
 if(busy)return;busy=true;render();status('Loading authorized review records…');
 try{
  const data=await customerRequest('fraud-sandbox'+(filter?'?'+new URLSearchParams({account:filter}):''));
  if(data.testMode!==true||!Array.isArray(data.reviews)||!Array.isArray(data.restrictions))throw Error('Invalid response');
  allowed=true;model=data;status(message??'Test review records updated.');
 }catch(e){allowed=false;model=null;status(e.status===401?'Sign in using an authorized staging account.':e.status===403?'Administrator access required.':'Fraud review sandbox unavailable.');}
 finally{busy=false;render();}
}
async function submit(body,message,reset=false){
 if(busy||!allowed)return;busy=true;render();status('Recording test review…');
 try{
  const d=await customerRequest('fraud-sandbox',{method:'POST',body});
  if(d.testMode!==true||(body.action==='create'?d.created!==true:d.recorded!==true))throw Error('Invalid response');
  if(reset)$('create-form').reset();
  busy=false;await refresh(message);
 }catch(e){busy=false;if(e.status===401||e.status===403){allowed=false;model=null;}render();status(e.status===409?'Review unavailable, already decided, or account not found.':e.status===403?'Administrator authorization denied.':'Unable to record the review. Refresh before retrying.');}
}
function decide(r,outcome,reviewedEvidence){
 if(busy||!allowed||!reviewedEvidence||!valid(r.id)||!model?.reviews.some(x=>x.id===r.id&&x.outcome==null))return;
 const prompt=outcome==='confirmed'?'Confirm this reviewed allegation? The test account will be permanently restricted and its sessions revoked.':'Dismiss this reviewed allegation? No new account restriction will be imposed.';
 if(!window.confirm(prompt))return;
 submit({action:'decide',reviewId:r.id,outcome,reviewedEvidence:true},outcome==='confirmed'?'Confirmed decision recorded in staging.':'Dismissal recorded.');
}
$('create-form').addEventListener('submit',e=>{e.preventDefault();const accountId=$('account').value.trim(),evidenceRef=$('evidence').value.trim(),category=$('category').value;if(valid(accountId)&&valid(evidenceRef)&&Object.hasOwn(categories,category))submit({action:'create',accountId,evidenceRef,category},'Allegation recorded. No restriction was imposed.',true);});
$('search-form').addEventListener('submit',e=>{e.preventDefault();if(busy)return;const value=$('filter').value.trim();if(value&&!valid(value))return;filter=value;refresh();});
$('clear').addEventListener('click',()=>{if(busy)return;filter='';$('filter').value='';refresh();});
$('refresh').addEventListener('click',()=>refresh());
refresh();
