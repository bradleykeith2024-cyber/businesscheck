// A short, optional, read-only workspace tour. No account or workspace identifier is persisted.
export const TOUR_PREFERENCE_KEY='bc.workspaceTour.v1';
const choices=new Set(['skipped','completed']);
export function readTourChoice(storage){
 try{const value=storage?.getItem(TOUR_PREFERENCE_KEY);return choices.has(value)?value:null;}catch{return null;}
}
export function saveTourChoice(storage,choice){
 if(!choices.has(choice))return false;
 try{if(!storage)return false;storage.setItem(TOUR_PREFERENCE_KEY,choice);return true;}catch{return false;}
}
function browserStorage(){try{return globalThis.localStorage;}catch{return null;}}
export function tourSteps(role,available){
 if(!['owner','admin','member','viewer'].includes(role))return [];
 const manager=['owner','admin'].includes(role),owner=role==='owner';
 const steps=[
  {key:'tools',title:'Find the right business tool',description:'Search by name or by what you want to do. The workspace shows only the tools available to your role.'},
  ...(owner?[{key:'growth',title:'Understand and improve your business',description:'Open Business Growth & Autopilot to see your Health Score, prepare an AI Advisor review, compare competitor observations, and review recommendations in the owner-controlled approval center. Nothing is approved or sent automatically.'}]:[]),
  ...(manager?[{key:'customers',title:'Manage customers and daily work',description:'Organize customers and follow-ups. Use the job, quote and finance tools to keep your business records together.'}]:role==='member'?[{key:'jobs',title:'Organize your work',description:'Open Jobs & scheduling to see the work available to your role.'}]:[]),
  ...(owner?[{key:'website',title:'Build your business website',description:'Choose a layout and theme, preview your site, and keep a private draft. Publishing is a separate owner decision.'}]:[]),
  {key:'assistant',title:'Ask BusinessCheck AI',description:'Ask a question when AI is enabled for your workspace. You decide when to submit a question; taking this tour never calls AI.'}
 ];
 return steps.filter(step=>available.includes(step.key));
}
function create(tag,cls,text){
 const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;
}
function button(text,click,secondary=false){
 const el=create('button',secondary?'bc-tour-secondary':'',text);el.type='button';el.addEventListener('click',click);return el;
}
// Only navigation, highlights and a local preference are affected. In particular,
// never open details, click another tool, write a document or invoke the AI assistant.
export function mountWorkspaceTour(root,{role,targets,storage=browserStorage()}){
 const available=Object.keys(targets).filter(key=>targets[key]?.isConnected&&!targets[key].hidden);
 const steps=tourSteps(role,available);
 let choice=readTourChoice(storage),index=-1,highlight=null,disposed=false;
 root.replaceChildren();root.hidden=!steps.length;
 if(!steps.length)return {dispose(){}};
 const launch=create('div','bc-tour-launcher');
 const panel=create('div','bc-tour-panel');panel.hidden=true;
 panel.setAttribute('role','region');panel.setAttribute('aria-label','Guided workspace tour');
 const progress=create('p','bc-tour-progress'),heading=create('h2','bc-tour-title'),description=create('p','bc-tour-description');
 heading.tabIndex=-1;progress.setAttribute('role','status');
 const controls=create('div','bc-tour-controls');
 const back=button('Back',()=>go(index-1),true);
 const next=button('Next',()=>index===steps.length-1?finish('completed'):go(index+1));
 const exit=button('Exit tour',()=>finish('skipped'),true);
 controls.append(back,next,exit);panel.append(progress,heading,description,controls);
 root.append(launch,panel);
 function clearHighlight(){highlight?.classList.remove('bc-tour-target');highlight=null;}
 function keydown(event){if(index>=0&&event.key==='Escape'){event.preventDefault();finish('skipped');}}
 function showLauncher(focus=false){
  launch.hidden=false;launch.replaceChildren();
  if(choice){
   const restart=button('Restart tour',start,true);launch.append(restart);if(focus)restart.focus();
  }else{
   const label=create('p','bc-tour-invitation','New to BusinessCheck AI? Take a short, optional guided tour.');
   const startButton=button('Start tour',start),skip=button('Skip for now',()=>finish('skipped'),true);
   launch.append(label,startButton,skip);if(focus)startButton.focus();
  }
 }
 function go(position){
  if(disposed||position<0||position>=steps.length)return;
  clearHighlight();index=position;const step=steps[index],target=targets[step.key];
  panel.hidden=false;launch.hidden=true;
  panel.dataset.tourStep=step.key;progress.textContent='Step '+(index+1)+' of '+steps.length;
  heading.textContent=step.title;description.textContent=step.description;
  back.disabled=index===0;next.textContent=index===steps.length-1?'Finish tour':'Next';
  // Highlight the visible heading/summary, not the whole possibly large tool.
  if(target?.isConnected&&!target.hidden){
   highlight=target.querySelector('summary,h2,h3')||target;
   highlight.classList.add('bc-tour-target');
   highlight.scrollIntoView({block:'start',behavior:'auto'});
  }
  heading.focus({preventScroll:true});
 }
 function start(){
  if(disposed||index>=0)return;
  document.addEventListener('keydown',keydown);go(0);
 }
 function finish(value){
  if(disposed)return;
  choice=value;saveTourChoice(storage,value);index=-1;clearHighlight();
  document.removeEventListener('keydown',keydown);panel.hidden=true;delete panel.dataset.tourStep;
  showLauncher(true);
 }
 function dispose(){
  disposed=true;index=-1;clearHighlight();
  document.removeEventListener('keydown',keydown);root.replaceChildren();root.hidden=true;
 }
 showLauncher();return {dispose};
}
