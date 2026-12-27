// Deterministic business-growth foundation. No network, AI calls, or external actions.
export const growthActions=Object.freeze({
 finances:['Record your monthly finances',7,'Measure: save a reporting month with revenue and expenses.'],
 cash:['Review recorded costs and pricing',7,'Measure: identify the three largest controllable costs and review one service price.'],
 trend:['Review revenue momentum',14,'Measure: compare two completed months and identify one change to test.'],
 followup:['Review customer follow-ups',3,'Measure: review due records and decide which customers to contact. No messages are sent.'],
 followupdates:['Schedule customer follow-ups',7,'Measure: add appropriate follow-up dates to customer records.'],
 retention:['Review possible repeat-service opportunities',7,'Measure: review dated active customer records that have not recorded a service for at least 90 days; account for seasonality, bookings and contact consent.'],
 jobprofit:['Review completed-job profitability',7,'Measure: review the saved jobs with losses, lower profit or excess paid hours; adjust one scope, crew or pricing assumption before the next estimate.'],
 campaignreview:['Review campaign performance',7,'Measure: verify recorded attribution and spend for campaigns with no recorded conversion or revenue below campaign spend before changing the marketing budget.'],
 competitors:['Research three competitors',14,'Measure: collect three dated, public observations; do not guess prices or reviews.'],
 offer:['Refine a service offer',30,'Measure: choose one verified differentiator and draft an offer for review.'],
 goal:['Set a measurable revenue goal',14,'Measure: save a monthly revenue target and target date.'],
 growth:['Plan the next revenue milestone',60,'Measure: break the gap into weekly targets, then review progress.'],
 website:['Review your website conversion path',30,'Measure: confirm services, service area, contact buttons, and a clear next action.'],
 review:['Review results and adjust the roadmap',90,'Measure: review recorded results and complete or revise the next tasks.']
});
const own=(o,k)=>Object.hasOwn(o,k);
const obj=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const text=(v,max,min=0)=>typeof v==='string'&&v.length>=min&&v.length<=max;
const safeInt=v=>Number.isSafeInteger(v)&&v>=0;
const cents=v=>safeInt(v)&&v<=100000000000;
export const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export const validMonth=v=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const time=v=>typeof v==='string'&&v.length<=35&&Number.isFinite(Date.parse(v));
const id=v=>text(v,96,1)&&/^[a-zA-Z0-9_-]+$/.test(v);
const exact=(o,ks)=>obj(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
export const emptyGrowth=()=>({version:1,autopilot:false,scheduledReview:false,goal:null,competitors:[],tasks:[],deferred:[],reviews:[]});
const baseKeys=['version','autopilot','goal','competitors','tasks'];
function validExtras(s){
 const d=s.deferred??[],r=s.reviews??[];
 return Array.isArray(d)&&d.length<=Object.keys(growthActions).length&&new Set(d.map(x=>x?.action)).size===d.length&&d.every(x=>exact(x,['action','deferredAt','until'])&&own(growthActions,x.action)&&time(x.deferredAt)&&validDay(x.until))&&Array.isArray(r)&&r.length<=30&&new Set(r.map(x=>x?.day)).size===r.length&&r.every(x=>exact(x,['day','reviewedAt','score','coverage','pending'])&&validDay(x.day)&&time(x.reviewedAt)&&(x.score===null||Number.isInteger(x.score)&&x.score>=0&&x.score<=100)&&Number.isInteger(x.coverage)&&x.coverage>=0&&x.coverage<=100&&Number.isInteger(x.pending)&&x.pending>=0&&x.pending<=Object.keys(growthActions).length);
}
export function validGrowthState(s){
 return obj(s)&&baseKeys.every(k=>own(s,k))&&Object.keys(s).every(k=>baseKeys.includes(k)||k==='deferred'||k==='reviews'||k==='scheduledReview')&&(!own(s,'deferred')||Array.isArray(s.deferred))&&(!own(s,'reviews')||Array.isArray(s.reviews))&&(!own(s,'scheduledReview')||typeof s.scheduledReview==='boolean')&&validExtras(s)&&s.version===1&&typeof s.autopilot==='boolean'&&
 (s.goal===null||(exact(s.goal,['revenueCents','date'])&&cents(s.goal.revenueCents)&&s.goal.revenueCents>0&&validDay(s.goal.date)))&&
 Array.isArray(s.competitors)&&s.competitors.length<=12&&new Set(s.competitors.map(x=>x?.id)).size===s.competitors.length&&
 s.competitors.every(c=>exact(c,['id','name','source','service','price','strength','opportunity','date'])&&id(c.id)&&text(c.name,120,1)&&text(c.source,500)&&text(c.service,180)&&text(c.price,120)&&text(c.strength,300)&&text(c.opportunity,300)&&validDay(c.date)&&(!c.source||validPublicUrl(c.source)))&&
 Array.isArray(s.tasks)&&s.tasks.length<=150&&new Set(s.tasks.map(t=>t?.id)).size===s.tasks.length&&
 s.tasks.every(t=>exact(t,['id','action','reason','approvedAt','dueDate','completedAt'])&&id(t.id)&&own(growthActions,t.action)&&text(t.reason,500,1)&&time(t.approvedAt)&&validDay(t.dueDate)&&(t.completedAt===null||time(t.completedAt)));
}
export function validPublicUrl(raw){
 try{const u=new URL(raw);return (u.protocol==='https:'||u.protocol==='http:')&&!u.username&&!u.password&&u.hostname.length>0;}catch{return false;}
}
export function localDay(now=new Date()){return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');}
function addDays(date,days){if(!validDay(date))throw Error('Invalid date');const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
export function previousMonth(month){
 if(!validMonth(month))return null;
 const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);
}
export function customerSignals(records,today){
 if(!Array.isArray(records)||!validDay(today))return {customerCount:null,tracked:null,due:null};
 const tracked=records.map(r=>r?.followUp??r?.follow??'').filter(validDay);
 return {customerCount:records.length,tracked:tracked.length,due:tracked.filter(d=>d<=today).length};
}
// Transparent supporting evidence, not a churn prediction or a new weighted score.
export function retentionSignals(records,today){
 if(!Array.isArray(records)||records.length>500||!validDay(today))return null;
 const active=records.filter(r=>r?.status==='active');
 const dated=active.filter(r=>validDay(r.lastService)&&r.lastService<=today);
 const cutoff=addDays(today,-90);
 const candidates=dated.filter(r=>r.lastService<=cutoff&&(!r.nextService||validDay(r.nextService)&&r.nextService<today)).length;
 return {active:active.length,dated:dated.length,candidates};
}
function validRetention(r){return !!r&&[r.active,r.dated,r.candidates].every(safeInt)&&r.active<=500&&r.candidates<=r.dated&&r.dated<=r.active;}
const jobDriverActions=Object.freeze({
 'Revenue below estimate':'Review unpriced scope changes, discounts and the price agreed for similar jobs.',
 'Labor above estimate':'Compare recorded crew hours, setup time and loaded labor rates before changing the estimate.',
 'Materials above estimate':'Review measured quantities, waste, packaging and supplier costs before the next purchase.',
 'Other costs above estimate':'Check travel, equipment and allocated overhead before pricing similar work.'
});
function validJobSignals(j){
 const keys=['count','lossJobs','hoursOverJobs','profitChange'];
 if(!obj(j)||!exact(j,own(j,'driver')?[...keys,'driver']:keys)||!safeInt(j.count)||j.count<1||j.count>50||!safeInt(j.lossJobs)||j.lossJobs>j.count||!safeInt(j.hoursOverJobs)||j.hoursOverJobs>j.count||!Number.isSafeInteger(j.profitChange))return false;
 if(!own(j,'driver'))return true;
 const d=j.driver;
 return exact(d,['label','count','amount'])&&typeof d.label==='string'&&own(jobDriverActions,d.label)&&safeInt(d.count)&&d.count>=2&&d.count<=j.count&&safeInt(d.amount)&&d.amount>0;
}
export function repeatedJobDriver(jobs){
 if(!validJobSignals(jobs)||!jobs.driver)return null;
 const d=jobs.driver;
 return {evidence:d.label+' on '+d.count+' of '+jobs.count+' saved jobs ('+(d.amount/100).toLocaleString('en-US',{style:'currency',currency:'USD'})+' in unfavorable differences before offsets).',action:jobDriverActions[d.label]};
}
// Campaign records can predate spend tracking. Missing spend is not zero.
export function campaignSignals(payload){
 const records=payload?.records;
 if(!Array.isArray(records)||records.length>100||records.some(r=>!obj(r)||!id(r.id)||![r.sent,r.replies,r.converted,r.revenueCents].every(safeInt)||r.replies>r.sent||r.converted>r.sent||(own(r,'costCents')&&!safeInt(r.costCents)))||new Set(records.map(r=>r.id)).size!==records.length)return null;
 const result={count:records.length,sent:0,replies:0,converted:0,knownSpend:0,knownRevenue:0,missingSpend:0,noConversion:0,belowSpend:0};
 for(const r of records){
  result.sent+=r.sent;result.replies+=r.replies;result.converted+=r.converted;
  if(r.sent>0&&r.converted===0)result.noConversion++;
  if(!own(r,'costCents')){result.missingSpend++;continue;}
  result.knownSpend+=r.costCents;result.knownRevenue+=r.revenueCents;
  if(r.revenueCents<r.costCents)result.belowSpend++;
 }
 return validCampaignSignals(result)?result:null;
}
function validCampaignSignals(c){
 return exact(c,['count','sent','replies','converted','knownSpend','knownRevenue','missingSpend','noConversion','belowSpend'])&&Object.values(c).every(safeInt)&&c.count<=100&&c.replies<=c.sent&&c.converted<=c.sent&&c.missingSpend<=c.count&&c.noConversion<=c.count&&c.noConversion<=c.sent&&c.belowSpend<=c.count-c.missingSpend&&(c.belowSpend===0||c.knownSpend>0)&&(c.count>0||Object.values(c).every(v=>v===0))&&(c.missingSpend<c.count||c.knownSpend===0&&c.knownRevenue===0);
}
const clamp=(v,min=0,max=100)=>Math.max(min,Math.min(max,v));
export function evaluateGrowth(snapshot,state,today){
 if(!validGrowthState(state)||!validDay(today))throw Error('Invalid growth data.');
 const p=snapshot||{},knownFinance=validMonth(p.period)&&p.period<=today.slice(0,7)&&cents(p.revenue)&&cents(p.expenses)&&(p.revenue>0||p.expenses>0),knownTrend=knownFinance&&p.period<today.slice(0,7)&&cents(p.priorRevenue)&&p.priorRevenue>0&&p.priorPeriod===previousMonth(p.period);
 const cash=knownFinance?(p.revenue===0?0:clamp(50+250*(p.revenue-p.expenses)/p.revenue)):null;
 const trend=knownTrend?clamp(50+250*(p.revenue-p.priorRevenue)/p.priorRevenue):null;
 const hasFollowup=safeInt(p.tracked)&&p.tracked>0&&safeInt(p.due)&&p.due<=p.tracked;
 const follow=hasFollowup?100*(1-p.due/p.tracked):null;
 const plans=(state.goal?50:0)+(state.competitors.length>=3?50:Math.min(state.competitors.length,3)*50/3);
 const money=v=>'$'+(v/100).toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2});
 const margin=knownFinance&&p.revenue>0?100*(p.revenue-p.expenses)/p.revenue:null;
 const growth=knownTrend?100*(p.revenue-p.priorRevenue)/p.priorRevenue:null;
 const dimensions=[
  {key:'cash',name:'Recorded financial position',weight:40,score:cash,detail:knownFinance?(margin===null?'Recorded costs without revenue':margin.toFixed(1)+'% recorded margin')+' · '+p.period:'No usable recorded financial month',method:'Break-even scores 50; +20% recorded margin scores 100; −20% scores 0. A cost-only month scores 0.'},
  {key:'trend',name:'Revenue momentum',weight:20,score:trend,detail:knownTrend?(growth>=0?'+':'')+growth.toFixed(1)+'% vs '+p.priorPeriod:'Two consecutive completed reporting months are needed',method:'Flat revenue scores 50; growth of 20% scores 100; a decline of 20% scores 0.'},
  {key:'follow',name:'Customer follow-up',weight:25,score:follow,detail:hasFollowup?p.due+' of '+p.tracked+' tracked follow-ups due':p.customerCount===null?'Customer data unavailable':'No recorded follow-up dates',method:'Percentage of dated follow-ups not yet due. Undated customers are excluded.'},
  {key:'plan',name:'Growth planning',weight:15,score:plans,detail:(state.goal?'Revenue goal saved':'No goal saved')+' · '+state.competitors.length+' competitor observations',method:'Half credit for a saved revenue target; up to half credit for three competitor observations.'}
 ];
 const coverage=dimensions.reduce((sum,d)=>sum+(d.score===null?0:d.weight),0);
 const score=knownFinance&&coverage>=60?Math.round(dimensions.reduce((sum,d)=>sum+(d.score===null?0:d.score*d.weight),0)/coverage):null;
 const retention=validRetention(p.retention)?p.retention:null;
 const jobs=validJobSignals(p.jobs)?p.jobs:null;
 const campaigns=validCampaignSignals(p.campaigns)?p.campaigns:null;
 const actions=[],deferred=(state.deferred||[]).filter(d=>d.until>today);
 const recommend=(action,reason)=>{if(!deferred.some(d=>d.action===action)&&!state.tasks.some(t=>t.action===action&&t.completedAt===null))actions.push({action,title:growthActions[action][0],reason,days:growthActions[action][1],measure:growthActions[action][2],dueDate:addDays(today,growthActions[action][1])});};
 if(!knownFinance)recommend('finances','There is not enough recorded financial information to calculate a meaningful health score.');
 else{
  if(margin===null||margin<=5)recommend('cash','Recorded revenue minus recorded costs is '+money(p.revenue-p.expenses)+'. Review the underlying records before changing prices.');
  if(knownTrend&&growth<0)recommend('trend','Recorded revenue fell '+Math.abs(growth).toFixed(1)+'% compared with '+p.priorPeriod+'. Timing and seasonality may contribute.');
 }
 if(safeInt(p.due)&&p.due>0)recommend('followup',p.due+' recorded customer follow-up'+(p.due===1?' is':'s are')+' due. Review each before contacting anyone.');
 else if(safeInt(p.customerCount)&&p.customerCount>0&&p.tracked===0)recommend('followupdates','Customer records exist, but no valid follow-up dates are recorded.');
 if(retention?.candidates>0)recommend('retention',retention.candidates+' of '+retention.dated+' dated active customer records have no recorded service in at least 90 days and no recorded upcoming service. Verify actual needs and consent before any outreach; this does not establish churn.');
 const driver=repeatedJobDriver(jobs);
 if(jobs&&(jobs.lossJobs>0||jobs.hoursOverJobs>0||jobs.profitChange<0||driver))recommend('jobprofit',jobs.lossJobs+' of '+jobs.count+' saved completed jobs recorded a loss and '+jobs.hoursOverJobs+' exceeded estimated paid hours. Total recorded job profit differed from estimates by '+money(jobs.profitChange)+'. '+(driver?driver.evidence+' '+driver.action+' ':'Review scope and entered costs. ')+'These snapshots are separate from financial reports.');
 if(campaigns&&(campaigns.noConversion||campaigns.belowSpend))recommend('campaignreview',campaigns.noConversion+' saved campaigns with recorded messages have no recorded conversions; '+campaigns.belowSpend+' recorded revenue below known campaign spend. Counts can overlap. Check attribution and missing costs; these are not net profit or predictions.');
 if(state.competitors.length<3)recommend('competitors','You have '+state.competitors.length+' of three suggested competitor observations.');
 else recommend('offer','Three or more competitor observations are available. Check their accuracy and choose a real differentiator.');
 if(!state.goal)recommend('goal','A measurable target helps turn opportunities into a roadmap.');
 else if(knownFinance&&state.goal.revenueCents>p.revenue)recommend('growth','The gap from '+p.period+' recorded revenue to your monthly target is '+money(state.goal.revenueCents-p.revenue)+'. This is a target, not a forecast.');
 recommend('website','Check that your website explains what you offer, where you serve, and how customers can reach you.');
 recommend('review','Review completed work and actual business results before choosing the next actions.');
 return {score,coverage,dimensions,actions,deferred,retention,jobs,campaigns,period:knownFinance?p.period:null,customerCount:safeInt(p.customerCount)?p.customerCount:null,goalGap:state.goal&&knownFinance?Math.max(0,state.goal.revenueCents-p.revenue):null};
}
export function approveGrowthAction(state,recommendation,now=new Date(),today=localDay(now)){
 if(!validGrowthState(state)||!recommendation||!own(growthActions,recommendation.action)||!text(recommendation.reason,500,1)||state.tasks.length>=150||(state.deferred||[]).some(d=>d.action===recommendation.action&&d.until>today)||state.tasks.some(t=>t.action===recommendation.action&&t.completedAt===null))throw Error('Action is unavailable or already pending.');
 const action=recommendation.action;
 const task={id:action+'_'+now.getTime(),action,reason:recommendation.reason,approvedAt:now.toISOString(),dueDate:addDays(today,growthActions[action][1]),completedAt:null};
 if(state.tasks.some(t=>t.id===task.id))throw Error('Action already recorded.');
 return {...state,tasks:[...state.tasks,task]};
}
export function completeGrowthTask(state,id,done,now=new Date()){
 if(!validGrowthState(state)||!state.tasks.some(t=>t.id===id)||typeof done!=='boolean')throw Error('Unknown task.');
 const task=state.tasks.find(t=>t.id===id);
 if(!done&&state.tasks.some(t=>t.id!==id&&t.action===task.action&&t.completedAt===null))throw Error('Another task for this action is already pending.');
 return {...state,tasks:state.tasks.map(t=>t.id===id?{...t,completedAt:done?now.toISOString():null}:t)};
}
export function deferGrowthAction(state,action,now=new Date(),today=localDay(now)){
 if(!validGrowthState(state)||!own(growthActions,action)||!validDay(today)||state.tasks.some(t=>t.action===action&&t.completedAt===null))throw Error('Cannot postpone this action.');
 return {...state,deferred:[...(state.deferred||[]).filter(d=>d.action!==action&&d.until>today),{action,deferredAt:now.toISOString(),until:addDays(today,7)}]};
}
export function restoreGrowthAction(state,action){
 if(!validGrowthState(state)||!own(growthActions,action))throw Error('Invalid postponed action.');
 return {...state,deferred:(state.deferred||[]).filter(d=>d.action!==action)};
}
// One explicit recorded review per local day. No provider requests or background writes.
export function recordGrowthReview(state,result,now=new Date(),today=localDay(now)){
 if(!validGrowthState(state)||!result||!validDay(today)||!Array.isArray(result.actions)||!(result.score===null||Number.isInteger(result.score)&&result.score>=0&&result.score<=100)||!Number.isInteger(result.coverage)||result.coverage<0||result.coverage>100||result.actions.length>Object.keys(growthActions).length)throw Error('Invalid review.');
 const entry={day:today,reviewedAt:now.toISOString(),score:result.score,coverage:result.coverage,pending:result.actions.length};
 return {...state,reviews:[...(state.reviews||[]).filter(r=>r.day!==today),entry].sort((a,b)=>a.day.localeCompare(b.day)).slice(-30)};
}
const advisorFocus=Object.freeze({general:'Prioritize the overall business opportunities.',revenue:'Focus on measurable revenue and margin improvements, without forecasting or inventing numbers.',customers:'Focus on customer follow-up and retention; propose drafts only.',marketing:'Focus on marketing, public competitor research and website conversion ideas; never invent observations.',operations:'Focus on scheduling, workflows, repeatable internal tasks and operational efficiency.'});
export function growthAiPrompt(result,state,focus='general'){
 if(!own(advisorFocus,focus))throw Error('Unknown advisor focus.');
 const dims=result.dimensions.map(d=>d.name+': '+d.detail).join('; ')+(validRetention(result.retention)?'; Repeat-service evidence: '+result.retention.candidates+' of '+result.retention.dated+' dated active customer records are candidates for review, not a churn estimate':'')+(validJobSignals(result.jobs)?'; Saved completed-job evidence: '+result.jobs.count+' snapshots, '+result.jobs.lossJobs+' recorded losses, '+result.jobs.hoursOverJobs+' above estimated paid hours, aggregate job profit difference versus estimates $'+(result.jobs.profitChange/100).toFixed(2)+'. These snapshots do not establish overall business profit or actual cash receipts':'')+(validCampaignSignals(result.campaigns)?'; Recorded campaign evidence: '+result.campaigns.count+' campaigns, '+result.campaigns.noConversion+' with messages and no recorded conversion, '+result.campaigns.belowSpend+' with revenue below recorded spend, '+result.campaigns.missingSpend+' missing spend. Not net profit or a benchmark':'');
 return 'Review these aggregate BusinessCheck planning signals as advisory only. Health score: '+(result.score===null?'insufficient data':result.score+'/100')+'; evidence coverage '+result.coverage+'%. '+dims+'. Owner target: '+(state.goal?'$'+(state.goal.revenueCents/100).toFixed(2)+' monthly by '+state.goal.date:'not set')+'. Approved internal tasks: '+state.tasks.filter(t=>!t.completedAt).length+' pending, '+state.tasks.filter(t=>!!t.completedAt).length+' completed. Suggested actions: '+result.actions.map(a=>a.title).join('; ')+'. '+advisorFocus[focus]+' Explain uncertainties and propose a prioritized 30/60/90-day plan with measurable steps. Do not invent competitors, promise results, contact anyone, or perform actions.';
}

// Only explicit submission via the existing guarded endpoint. Advisor mode
// excludes prior conversations, personalization and web lookup by construction.
export function growthAdvisorRequest(workspace,message){
 if(typeof workspace!=='string'||!workspace||workspace.length>128||typeof message!=='string'||!message.trim()||message.length>4000)throw Error('Invalid advisor draft.');
 return {workspace,message,history:[],useBusinessProfile:false,webSearch:false};
}
export function localAdvisorPlan(result,focus='general'){
 if(!own(advisorFocus,focus)||!Array.isArray(result?.actions))throw Error('Invalid advisor review.');
 const priority={general:[],revenue:['finances','cash','jobprofit','trend','goal','growth'],customers:['followup','retention','followupdates'],marketing:['campaignreview','competitors','offer','website'],operations:['jobprofit','review','followup','finances']}[focus];
 const actions=result.actions.filter(a=>own(growthActions,a.action)).map(a=>a.action);
 return [...new Set(actions)].sort((a,b)=>(priority.includes(a)?priority.indexOf(a):100)-(priority.includes(b)?priority.indexOf(b):100)).slice(0,3).map(action=>({title:growthActions[action][0],measure:growthActions[action][2],days:growthActions[action][1]}));
}

// Classify only explicit active/prospective customer records, using calendar days.
// A past recorded date does not prove that a service was missed or is overdue.
export function customerServiceCategory(record,today){
 if(!validDay(today)||!record||!['active','prospective'].includes(record.status))return 'excluded';
 const date=record.nextService;
 if(date===undefined||date===null||date==='')return 'missing';
 if(!validDay(date))return 'invalid';
 const days=(Date.parse(date)-Date.parse(today))/86400000;
 return days<0?'past':days===0?'today':days<=7?'soon':'later';
}
export function customerServiceDateCounts(records,today){
 if(!validDay(today)||!Array.isArray(records)||records.length>500)return null;
 const counts={past:0,today:0,soon:0,later:0,missing:0,invalid:0,excluded:0};
 for(const record of records)counts[customerServiceCategory(record,today)]++;
 return counts;
}

// A CRM service draft is a private suggestion, never a scheduled job.
// A past, invalid or absent date is intentionally left blank for owner review.
export function customerServiceDraft(record,today){
 if(!validDay(today)||!record||!['active','prospective'].includes(record.status)||typeof record.service!=='string')return null;
 const title=record.service.trim().replace(/\s+/g,' ');
 const date=validDay(record.nextService)&&record.nextService>=today?record.nextService:'';
 const draft={title,date};
 return validCustomerServiceDraft(draft,today)?draft:null;
}
export function validCustomerServiceDraft(draft,today){
 return validDay(today)&&exact(draft,['title','date'])&&text(draft.title,160,1)&&draft.title.trim()===draft.title&&!!draft.title&&(draft.date===''||validDay(draft.date)&&draft.date>=today);
}
