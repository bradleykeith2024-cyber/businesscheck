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

// Service-first starter routes for common industries. These are navigation
// suggestions to existing tools, not claims that specialist automation exists.
const servicePresets=[
 {name:'Cleaning',match:/^(cleaning|house cleaning|commercial cleaning|janitorial|residential cleaning|office cleaning|maid service)( services?)?$/,tools:['quotes','jobs','customers'],steps:['Describe rooms, surfaces, frequency and exclusions before quoting.','Set the visit date, crew and site instructions after acceptance.','Record last and next service dates for repeat visits.'],estimate:['area','Use measured cleanable floor area for an area-based job. Enter your own square feet per worker-hour; use whole job for fixed tasks.']},
 {name:'Lawn care & landscaping',match:/^(lawn care|landscaping|lawn care and landscaping|lawn care & landscaping|lawn mowing|yard maintenance|landscape maintenance)( services?)?$/,tools:['estimate','jobs','quotes'],steps:['Measure the service area and account for setup, travel, materials and crew hours.','Schedule recurring or one-time work after confirming conditions and crew.','Prepare a quote with scope, frequency and excluded work.'],estimate:['area','Measure the mowable or worked area. Use your recorded productivity and include setup and travel costs.']},
 {name:'Contracting',match:/^(contractor|contractors|general contractor|construction|handyman|home repair|remodeling|renovation)( services?)?$/,tools:['estimate','contracts','quotes'],steps:['Measure the job sections and price material packages, waste and labor.','Prepare terms and scope for your review before use.','Quote the agreed scope and exclusions before recording acceptance.'],estimate:['area','For measured surfaces, choose square feet; change to linear feet or whole job when the scope is better measured another way.']},
 {name:'Auto detailing',match:/^(detailing|auto detailing|car detailing|mobile detailing)( services?)?$/,tools:['customers','quotes','jobs'],steps:['Record vehicle-service needs and appropriate follow-up dates.','Quote the chosen detail package and extra work explicitly.','Confirm the vehicle, visit date and access before scheduling.'],estimate:['fixed','Use whole-job scope for a single detail. Enter one divided by your estimated productive worker-hours as the rate.']},
 {name:'HVAC',match:/^(hvac|heating and cooling|heating and air|heating & air|air conditioning)( services?)?$/,tools:['jobs','estimate','quotes'],steps:['Confirm the service appointment, site and qualified crew.','Estimate labor, equipment and parts using verified job details.','Quote the agreed service scope before recording acceptance.'],estimate:['fixed','For one service call, use whole-job labor. Enter one divided by estimated productive worker-hours and add the actual parts and other costs.']},
 {name:'Salon & personal services',match:/^(salon|hair salon|barber|barbershop|beauty salon|nail salon|personal services)( services?)?$/,tools:['jobs','customers','campaigns'],steps:['Schedule appointments with realistic service and cleanup time.','Record customer preferences and follow-up dates only where appropriate.','Review recorded campaign responses and conversions before changing promotions.'],estimate:['fixed','Use whole-job scope for one appointment. Enter one divided by the planned productive worker-hours and your actual product costs.']},
 {name:'Freelance services',match:/^(freelance|freelancer|consultant|consulting|creative services|professional services|photography|photographer)( services?)?$/,tools:['quotes','contracts','reports'],steps:['Describe deliverables, revision limits and milestones in a quote.','Prepare agreement terms for review before use.','Review recorded receipts and expenses to check business performance.'],estimate:['fixed','Use whole job for one project or deliverable. Enter one divided by your estimated productive worker-hours.']},
 {name:'Plumbing',match:/^(plumber|plumbers|plumbing)( services?)?$/,tools:['jobs','estimate','quotes'],steps:['Confirm the service call, access and crew availability.','Estimate verified parts, labor and travel for the repair.','Quote the diagnostic or agreed repair scope before acceptance.'],estimate:['fixed','Use whole job for one service call, or linear feet for measured pipe work. Use your own labor and parts assumptions.']},
 {name:'Electrical services',match:/^(electrician|electricians|electrical|electrical contractor)( services?)?$/,tools:['jobs','estimate','quotes'],steps:['Confirm the appointment and assign appropriate qualified staff.','Estimate parts and labor using the verified work scope.','Quote the defined work, exclusions and terms for review.'],estimate:['fixed','Use whole job for a service call or linear feet for measured runs. Enter verified quantities and your own productivity.']},
 {name:'Painting',match:/^(painting|house painting|commercial painting|painter|painters|painting contractor)( services?)?$/,tools:['estimate','quotes','jobs'],steps:['Measure paintable surfaces and include preparation, coats, waste and labor.','Quote the surfaces, paint specification, preparation and exclusions.','Confirm access, staging and work dates after acceptance.'],estimate:['area','Measure actual paintable surfaces. Enter your own measured area per worker-hour and material coverage.']},
 {name:'Pressure washing',match:/^(pressure washing|power washing|soft washing|exterior cleaning)( services?)?$/,tools:['estimate','quotes','jobs'],steps:['Measure washable surfaces and estimate setup, materials and travel.','Quote surfaces and cleaning scope with any exclusions.','Confirm site access, water availability and scheduling.'],estimate:['area','Measure the surface being cleaned; enter your own production rate and actual supplies and setup costs.']},
 {name:'Roofing & exterior work',match:/^(roofing|roofer|roofing contractor|siding|gutter installation|gutter cleaning)( services?)?$/,tools:['estimate','contracts','quotes'],steps:['Use verified dimensions and enter materials, waste and labor.','Prepare scope and service terms for review.','Quote the verified work and exclusions before recording acceptance.'],estimate:['area','For roof or siding surfaces, enter verified actual area; for gutters use linear feet. Never assume a roof area from ground measurements alone.']},
 {name:'Pest control',match:/^(pest control|exterminator|extermination)( services?)?$/,tools:['customers','jobs','quotes'],steps:['Record service history and follow-up dates for the customer.','Confirm treatment scope and schedule with appropriately qualified personnel.','Prepare the service quote for review.'],estimate:['fixed','Use whole-job scope for a visit, or area when the verified scope is area-based. Enter your own labor and supply costs.']},
 {name:'Pool maintenance',match:/^(pool service|pool maintenance|pool cleaning|spa maintenance)( services?)?$/,tools:['customers','jobs','quotes'],steps:['Record service frequency and next visit dates.','Plan the visit and confirm site access and supplies.','Quote the service frequency and agreed scope.'],estimate:['fixed','Use whole job for one maintenance visit and enter your own productive worker-hours and supply costs.']},
 {name:'Pet services',match:/^(pet grooming|dog grooming|mobile grooming|dog walking|pet sitting|pet care)( services?)?$/,tools:['jobs','customers','quotes'],steps:['Schedule services with realistic appointment and cleanup time.','Record service preferences and follow-up dates where appropriate.','Prepare a quote for the requested service package.'],estimate:['fixed','Use whole job for a single appointment and enter your own planned worker-hours and actual supplies.']}
];
const existingToolNames=Object.freeze({quotes:'Quotes & invoices',jobs:'Jobs & scheduling',customers:'Customer Manager',estimate:'Job Intelligence',contracts:'Contracts & document templates',campaigns:'Campaign performance',reports:'Financial reports'});
function matchIndustry(profile,role){
 if(!['owner','admin'].includes(role)||typeof profile?.industry!=='string')return null;
 const industry=profile.industry.trim().toLowerCase().replace(/\s+/g,' ');
 return servicePresets.find(p=>p.name.toLowerCase()===industry||p.match.test(industry))||null;
}
export function industryGuideOptions(){return servicePresets.map(p=>p.name);}
export function industryStarterTools(profile,role,available){
 const preset=matchIndustry(profile,role);
 if(!preset)return null;
 const tools=preset.tools.filter(key=>available.includes(key)).map(key=>({key,label:existingToolNames[key]}));
 return tools.length?{name:preset.name,tools}:null;
}

// Role-visible actions are guidance only; no writes or implied specialist capabilities.
export function industryStarterGuide(profile,role,available){
 const preset=matchIndustry(profile,role);
 if(!preset)return null;
 const tools=preset.tools.map((key,i)=>({key,label:existingToolNames[key],description:preset.steps[i]})).filter(t=>available.includes(t.key));
 return tools.length?{name:preset.name,tools}:null;
}
export function industryEstimateStarter(profile,role){
 const preset=matchIndustry(profile,role);
 return preset?{name:preset.name,basis:preset.estimate[0],description:preset.estimate[1]}:null;
}
