import {evaluateGrowth,validGrowthState,localDay,growthActions,approveGrowthAction,completeGrowthTask,growthAiPrompt,localAdvisorPlan,deferGrowthAction,restoreGrowthAction,recordGrowthReview} from './growth-engine.js';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const btn=(label,action,disabled=false)=>{const n=el('button',label,'bc-growth-btn');n.type='button';n.disabled=disabled;n.onclick=action;return n;};
const field=(form,label,type,max,value='')=>{const wrap=el('label',label),input=el(type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type;if(max)input.maxLength=max;input.value=value;wrap.append(input);form.append(wrap);return input;};
const currency=cents=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
export function mountGrowthHub(root,{load,save,snapshot,onAsk,onHealth,isVisible=()=>true}){
 root.classList.add('bc-growth-tool');
 const tabs=el('div',undefined,'bc-growth-tabs'),body=el('div'),notice=el('p',undefined,'bc-growth-note');
 notice.setAttribute('role','status');
 const labels=['Health Dashboard & AI Advisor','Competitor Analysis','Business Growth Roadmap','Business Autopilot'];
 let tab=0,state=null,revision=null,data=null,result=null,busy=false,disposed=false,conflict=false,loadedAt='',advisorFocus='general';
 const active=()=>!disposed&&root.isConnected;
 const buttons=labels.map((label,i)=>btn(label,()=>{if(!busy){tab=i;render();}}));
 tabs.append(...buttons);root.replaceChildren(tabs,notice,body);
 function compute(){result=data&&state?evaluateGrowth(data,state,localDay()):null;if(onHealth)onHealth(result);}
 function select(index){tab=index;render();}
 async function persist(next,msg){
  if(!active()||busy||!state||conflict)return;
  if(!validGrowthState(next)){notice.textContent='Check the fields and limits before saving.';return;}
  busy=true;render();notice.textContent='Saving…';
  try{const saved=await save(next,revision);if(!active())return;revision=saved.revision;state=next;compute();notice.textContent=msg;}
  catch(e){if(active()){conflict=true;notice.textContent='Save could not be confirmed. Refresh the tool before trying again. Your previous records were not intentionally replaced.';}}
  finally{busy=false;if(active())render();}
 }
 async function refresh({quiet=false}={}){
  if(busy||!active())return;
  busy=true;
  if(!quiet){notice.textContent='Reading saved business records…';render();}
  try{
   const today=localDay(),[saved,signals]=await Promise.all([load(),snapshot(today)]);
   if(!active())return;state=saved.state;revision=saved.revision;data=signals;conflict=false;compute();loadedAt=new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
   notice.textContent='Records reviewed at '+loadedAt+'. No external actions were taken.';
  }catch{if(active()){result=null;data=null;conflict=true;if(onHealth)onHealth(null);notice.textContent='Could not read or verify saved records. Refresh before saving or approving actions.';}}
  finally{busy=false;if(active())render();}
 }
 function heading(title,desc){body.append(el('h2',title),el('p',desc,'bc-growth-note'));}
 function block(title,description){const card=el('div',undefined,'bc-growth-card');card.append(el('h3',title));if(description)card.append(el('p',description));return card;}
 function advisorControls(label,disabled){
  const group=el('div',undefined,'bc-growth-card'),wrap=el('label','Advisor focus '),focus=el('select');
  focus.setAttribute('aria-label','Advisor focus');
  for(const [value,name] of [['general','Overall business'],['revenue','Revenue and margin'],['customers','Customer retention'],['marketing','Marketing and website'],['operations','Operations']])focus.add(new Option(name,value));
  focus.value=advisorFocus;focus.disabled=disabled;focus.onchange=()=>{advisorFocus=focus.value;render();};wrap.append(focus);
  group.append(wrap,el('h4','Local recommendations — no AI required'));const plan=localAdvisorPlan(result,advisorFocus);if(!plan.length)group.append(el('p','Review the existing roadmap; no new recommendations.'));for(const item of plan)group.append(el('p',item.title+' · '+item.days+' days — '+item.measure));group.append(btn(label,()=>onAsk(growthAiPrompt(result,state,advisorFocus)),disabled),el('p','Only aggregate health signals, goal and task counts are included. Review the draft before sending; AI is never invoked automatically.','bc-growth-note'));
  return group;
 }
 function postpone(a,disabled){return btn('Postpone 7 days',()=>{try{void persist(deferGrowthAction(state,a.action),'Recommendation postponed for seven days. No external actions taken.');}catch(e){notice.textContent=e.message;}},disabled);}
 function reviewHistory(disabled){
  const card=block('Review history','Save a snapshot of the current review to compare health scores and evidence over time. At most one snapshot per day; up to 30 days retained.');
  card.append(btn('Save today’s review',()=>{try{void persist(recordGrowthReview(state,result),'Review snapshot saved. No external actions taken.');}catch(e){notice.textContent=e.message;}},disabled));
  for(const r of [...(state.reviews||[])].reverse())card.append(el('p',r.day+' · '+(r.score===null?'Insufficient data':r.score+' / 100')+' · '+r.coverage+'% evidence · '+r.pending+' recommendations'));
  if(!(state.reviews||[]).length)card.append(el('p','No saved reviews yet.'));
  return card;
 }
 function render(){
  buttons.forEach((b,i)=>{b.setAttribute('aria-pressed',String(tab===i));b.disabled=busy;});
  body.replaceChildren();
  const top=el('div',undefined,'bc-growth-actions');top.append(btn('Refresh business data',()=>refresh(),busy));body.append(top);
  if(!state||!result){body.append(el('p',busy?'Loading business records…':'No verified evaluation available. Refresh business data.'));return;}
  const disabled=busy||conflict;
  if(tab===0){
   heading('Business Health Score','An explainable planning indicator, not an audited financial result or industry benchmark. Based on recorded financial activity, follow-ups and planning.');
   const overview=block(result.score===null?'Insufficient data':result.score+' / 100',result.coverage+'% of score weights supported by available information.');
   overview.classList.add('bc-growth-highlight');
   overview.append(el('p',result.period?'Financial reporting period: '+result.period+'. A current partial month may not reflect full-month results.':'Record revenue and costs, then track follow-ups or consecutive completed months to calculate a score.'));
   body.append(overview);
   const grid=el('div',undefined,'bc-growth-grid');
   for(const d of result.dimensions){const card=block(d.name,d.detail);card.append(el('strong',(d.score===null?'Not measured':Math.round(d.score)+' / 100')+' · '+d.weight+'% weight'));if(d.score!==null){const meter=el('progress');meter.max=100;meter.value=d.score;meter.setAttribute('aria-label',d.name);card.append(meter);}card.append(el('p',d.method,'bc-growth-note'));grid.append(card);}
   body.append(grid);
   if(result.retention){const r=result.retention;body.append(block('Repeat-service evidence (not scored)',r.dated+' of '+r.active+' active customer records have a usable last-service date. '+r.candidates+' have not recorded a service in at least 90 days and have no recorded upcoming service. Records may be incomplete or seasonal; this is not a customer-loss estimate.'));}
   if(result.jobs){const j=result.jobs;body.append(block('Completed-job evidence (not scored)',j.count+' saved completed-job snapshots. '+j.lossJobs+' recorded a loss, '+j.hoursOverJobs+' exceeded estimated paid hours. Total job profit difference from estimates: '+currency(j.profitChange)+'. Based on entered amounts; separate from financial reports.'));}
   if(result.campaigns){const c=result.campaigns;body.append(block('Campaign evidence (not scored)',c.count+' saved campaigns; '+c.noConversion+' with messages and no recorded conversions; '+c.belowSpend+' with recorded revenue below campaign spend; '+c.missingSpend+' missing spend. Counts may overlap. Not net profit or a forecast.'));}
   const advisor=block('AI Advisor','Your advisor starts with the same health signals shown above. Review the leading opportunities below, then prepare an AI review using these aggregate signals. AI is not called automatically.');advisor.classList.add('bc-growth-highlight');for(const a of result.actions.slice(0,3)){const insight=el('div',undefined,'bc-growth-card');insight.append(el('h3',a.title),el('p',a.reason),el('p',a.measure),btn('Approve & add to roadmap',()=>{try{void persist(approveGrowthAction(state,a),'Approved: internal roadmap task added. No external actions taken.');}catch(e){notice.textContent=e.message;}},disabled));advisor.append(insight);}if(onAsk)advisor.append(advisorControls('Prepare AI Advisor review',disabled));advisor.append(btn('Review all opportunities in Business Autopilot',()=>select(3),disabled),btn('Open growth roadmap',()=>select(2),disabled));body.append(advisor);
  }else if(tab===1){
   heading('Competitor Analysis','Compare dated observations from public sources. BusinessCheck does not automatically search the web or verify these entries. Record only public business information.');
   const form=el('form',undefined,'bc-growth-form'),fields={};
   for(const [k,label,type,max,v] of [['name','Competitor business name','text',120,''],['source','Public source URL (optional)','url',500,''],['service','Service / offering','text',180,''],['price','Observed public pricing (optional)','text',120,''],['strength','Strength / customer experience','textarea',300,''],['opportunity','Possible differentiator for your business','textarea',300,''],['date','Observation date','date',0,localDay()]])fields[k]=field(form,label,type,max,v);
   fields.name.required=fields.date.required=true;fields.date.max=localDay();
   const submit=el('button','Save competitor observation','bc-growth-btn');submit.type='submit';submit.disabled=disabled||state.competitors.length>=12;form.append(submit);
   form.onsubmit=e=>{e.preventDefault();if(disabled)return;const c={id:crypto.randomUUID(),...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value.trim()]))};if(c.date>localDay()){notice.textContent='Choose an observation date on or before today.';return;}void persist({...state,competitors:[...state.competitors,c]},'Competitor observation saved.');};
   body.append(form,el('h3','Saved observations ('+state.competitors.length+' / 12)'));
   const grid=el('div',undefined,'bc-growth-grid');
   for(const c of state.competitors){const card=block(c.name,'Observed '+c.date);for(const [k,label] of [['service','Offering'],['price','Public pricing'],['strength','Strength'],['opportunity','Opportunity'],['source','Source']])card.append(el('p',label+': '+(c[k]||'Not recorded')));card.append(btn('Remove observation',()=>{if(confirm('Remove this saved observation?'))void persist({...state,competitors:state.competitors.filter(x=>x.id!==c.id)},'Observation removed.');},disabled));grid.append(card);}
   body.append(grid);
  }else if(tab===2){
   heading('Business Growth Roadmap','Set a measurable goal and track approved work. These are target dates and suggested milestones, not forecasts.');
   const form=el('form',undefined,'bc-growth-form'),amount=field(form,'Monthly revenue target ($)','number',0,state.goal?String(state.goal.revenueCents/100):''),date=field(form,'Target date','date',0,state.goal?.date||'');
   amount.min='0.01';amount.max='1000000000';amount.step='0.01';amount.required=date.required=true;
   const submit=el('button','Save growth goal','bc-growth-btn');submit.type='submit';submit.disabled=disabled;form.append(submit);
   form.onsubmit=e=>{e.preventDefault();if(disabled)return;const revenueCents=Math.round(Number(amount.value)*100);void persist({...state,goal:{revenueCents,date:date.value}},'Growth goal saved.');};
   if(state.goal){form.append(btn('Remove goal',()=>{if(confirm('Remove your saved goal?'))void persist({...state,goal:null},'Growth goal removed.');},disabled));body.append(el('p','Target: '+currency(state.goal.revenueCents)+' monthly by '+state.goal.date+(result.goalGap===null?'':'. Recorded-period gap: '+currency(result.goalGap)+'.')));}
   body.append(form,el('h3','Suggested 30 / 60 / 90-day plan'));
   const grid=el('div',undefined,'bc-growth-grid');
   for(const [label,min,max] of [['First 30 days',0,30],['Days 31–60',31,60],['Days 61–90',61,90]]){const card=block(label);const actions=result.actions.filter(a=>a.days>=min&&a.days<=max);if(!actions.length)card.append(el('p','No new recommendations for this phase.'));for(const a of actions)card.append(el('p',a.title+' — '+a.measure));grid.append(card);}
   body.append(grid,btn('Review and approve recommendations',()=>select(3),disabled),el('h3','Approved roadmap tasks'));
   if(!state.tasks.length)body.append(el('p','No approved tasks yet.'));
   for(const task of [...state.tasks].reverse()){const [title,,measure]=growthActions[task.action],card=block(title,task.reason);card.append(el('p',measure),el('p',(task.completedAt?'Completed':'Pending')+' · Due '+task.dueDate+' · Approved '+task.approvedAt.slice(0,10)),btn(task.completedAt?'Reopen task':'Mark complete',()=>{try{void persist(completeGrowthTask(state,task.id,!task.completedAt),task.completedAt?'Task reopened.':'Task marked complete.');}catch(e){notice.textContent=e.message;}},disabled));body.append(card);}
  }else{
   heading('Business Autopilot','Your owner-controlled business review system. The initial release uses explainable rules and can prepare a review for the existing AI assistant. It never spends money, contacts customers, publishes content, or runs actions without your approval.');
   const card=block(state.autopilot?'Monitoring enabled':'Monitoring paused','When enabled, BusinessCheck reviews saved records every minute while the Health Dashboard or Business Autopilot tab is open and visible. It does not run in the background when closed.');
   const label=el('label','');const check=el('input');check.type='checkbox';check.checked=state.autopilot;check.disabled=disabled;label.append(check,document.createTextNode(' Enable open-tool monitoring'));check.onchange=()=>persist({...state,autopilot:check.checked},check.checked?'Open-tool monitoring enabled.':'Monitoring paused.');card.append(label);const daily=el('input');daily.type='checkbox';daily.checked=state.scheduledReview===true;daily.disabled=disabled;const dailyLabel=el('label');dailyLabel.append(daily,document.createTextNode(' Permit private daily review when available'));daily.onchange=()=>persist({...state,scheduledReview:daily.checked},daily.checked?'Daily review permission saved. Background scheduling is not active.':'Daily review permission withdrawn.');card.append(dailyLabel,el('p','Separate opt-in for private review snapshots only. Scheduling is not active; no external actions.','bc-growth-note'));body.append(card);
   if(onAsk)body.append(advisorControls('Prepare AI review draft',disabled));
   const summary=block('Owner approval center',result.actions.length+' awaiting approval · '+result.deferred.length+' postponed · '+state.tasks.filter(t=>!t.completedAt).length+' approved tasks pending');body.append(summary,el('h3','Recommendations awaiting your approval'));
   for(const a of result.actions){const card=block(a.title,a.reason);card.append(el('p',a.measure),el('p','Suggested due date: '+a.dueDate),btn('Approve & add to roadmap',()=>{try{void persist(approveGrowthAction(state,a), 'Approved: internal roadmap task added. No external actions taken.');}catch(e){notice.textContent=e.message;}},disabled),postpone(a,disabled));body.append(card);}
   if(!result.actions.length)body.append(el('p','No new actions awaiting approval. Review your roadmap.'));body.append(btn('Open growth roadmap',()=>select(2),disabled),el('h3','Postponed recommendations'));for(const d of result.deferred){const card=block(growthActions[d.action][0],'Postponed until '+d.until+'.');card.append(btn('Restore to approval queue',()=>persist(restoreGrowthAction(state,d.action),'Recommendation restored to the approval queue.'),disabled));body.append(card);}if(!result.deferred.length)body.append(el('p','No postponed recommendations.'));body.append(reviewHistory(disabled));
  }
 }
 const timer=setInterval(()=>{if(active()&&isVisible()&&document.visibilityState==='visible'&&state?.autopilot&&!busy&&!conflict&&(tab===0||tab===3))void refresh({quiet:true});},60000);
 render();void refresh();
 return {refresh,dispose(){disposed=true;clearInterval(timer);}};
}
