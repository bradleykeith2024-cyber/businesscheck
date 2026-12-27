// Shared browser/server schema. Optional, categorical workspace information only.
// Existing profiles without these answers remain valid; never collect customer identities.
export const onboardingChoices=Object.freeze({
 businessStage:Object.freeze({label:'Business stage',options:Object.freeze([['starting','Just getting started'],['solo','Established solo business'],['team','Building a team'],['growing','Growing an established business']])}),
 biggestChallenge:Object.freeze({label:'Biggest challenge',options:Object.freeze([['customers','Finding and keeping customers'],['quotes','Estimating and invoicing'],['finances','Managing costs and cash flow'],['jobs','Scheduling and organizing work'],['website','Getting found online'],['growth','Planning business growth']])}),
 desiredOutcome:Object.freeze({label:'Desired outcome',options:Object.freeze([['customers','Build a repeat customer base'],['quotes','Create estimates faster'],['finances','Understand business finances'],['jobs','Save time on daily work'],['website','Improve online presence'],['growth','Set and track growth goals']])}),
 customerCountBand:Object.freeze({label:'Approximate active customer count',options:Object.freeze([['none','None yet'],['1-10','1–10'],['11-50','11–50'],['51-200','51–200'],['201-plus','201 or more']])})
});
export function validOnboardingAnswers(profile){
 if(!profile||typeof profile!=='object'||Array.isArray(profile))return false;
 return Object.entries(onboardingChoices).every(([key,{options}])=>!Object.hasOwn(profile,key)||profile[key]===''||options.some(([value])=>profile[key]===value));
}
export function onboardingAnswer(profile,key){
 const value=profile?.[key],definition=onboardingChoices[key];
 return definition?.options.some(([option])=>option===value)?value:'';
}
// The recommendation is advisory and only points to an already accessible tool.
// Never prioritize a route from unknown, invalid, or free-text user input.
export function onboardingRecommendation(profile,role,available){
 if(!['owner','admin'].includes(role)||!validOnboardingAnswers(profile))return null;
 const candidates=[onboardingAnswer(profile,'biggestChallenge'),onboardingAnswer(profile,'desiredOutcome')];
 const stage=onboardingAnswer(profile,'businessStage'),count=onboardingAnswer(profile,'customerCountBand');
 if(stage==='starting'||count==='none')candidates.push('customers','quotes');
 else if(stage==='team'||stage==='growing')candidates.push('jobs','finances');
 const allowed=['customers','quotes','finances','jobs',...(role==='owner'?['website','growth']:[])];
 return candidates.find(key=>allowed.includes(key)&&available.includes(key))||null;
}
