// Role-aware first-run guidance. Completion is derived only from a saved
// profile, never from browser storage or an unsaved input.
export function onboardingState(profile,role){
 const manager=['owner','admin'].includes(role);
 if(!manager&&!['member','viewer'].includes(role))return null;
 const filled=key=>typeof profile?.[key]==='string'&&profile[key].trim().length>0;
 const profileReady=filled('name')&&filled('industry')&&filled('services');
 return {manager,profileReady,steps:[
  ...(manager?[{key:'profile',label:'Set up your business profile',description:profileReady?'Your business name, industry and services are saved.':'Save your business name, industry and services. Other details are optional.',complete:profileReady}]:[]),
  {key:'jobs',label:'Organize your work',description:'View jobs and scheduling for your workspace.',complete:false},
  ...(manager?[{key:'customers',label:'Organize your customers',description:'Open Customer Manager to add or review customer records.',complete:false},{key:'quotes',label:'Prepare an estimate or quote',description:'Open Quotes & invoices to prepare your next quote.',complete:false}]:[]),
  {key:'assistant',label:'Ask BusinessCheck AI',description:'Explore AI assistance when enabled for this workspace.',complete:false}
 ]};
}
export function mountOnboarding(root,{profile,role,targets}){
 const state=onboardingState(profile,role);root.replaceChildren();root.hidden=!state;if(!state)return;
 const heading=document.createElement('h2');heading.textContent='Get started';
 const intro=document.createElement('p');intro.textContent='Choose a starting point. For pilot testing, use fictional records only. You can use the other tools without completing these suggestions.';root.append(heading,intro);
 for(const step of state.steps){
  const target=targets[step.key];if(!target||target.hidden)continue;
  const item=document.createElement('div');item.className='onboarding-step';
  const text=document.createElement('div'),title=document.createElement('strong'),description=document.createElement('p');
  title.textContent=step.label;description.textContent=step.description;text.append(title,description);
  const button=document.createElement('button');button.type='button';button.textContent=step.complete?'Review profile':({profile:'Set up profile',jobs:'Open jobs',customers:'Open customers',quotes:'Open quotes',assistant:'Open assistant'})[step.key]??'Open';
  button.addEventListener('click',()=>{if(target.hidden||!target.isConnected)return;if(target.tagName==='DETAILS')target.open=true;target.scrollIntoView({block:'start',behavior:'auto'});const focus=target.querySelector('summary,input:not([disabled]),textarea:not([disabled]),button:not([disabled])');focus?.focus({preventScroll:true});});
  item.append(text,button);root.append(item);
 }
}
