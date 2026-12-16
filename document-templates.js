// General-purpose starting drafts, not jurisdiction-specific legal forms.
const signature='Business representative: __________________  Date: __________\nOther party: __________________  Date: __________';
export const documentTemplates=Object.freeze([
 {id:'service',name:'Service agreement',category:'Agreements',body:`SERVICE AGREEMENT — DRAFT
Business: {{business}}
Customer: {{customer}}
Effective date: {{date}}
Service location: {{location}}

1. Scope of work
{{scope}}
Excluded work: [Describe exclusions.]
2. Schedule and access
{{schedule}}
Customer responsibilities: [Access, utilities, site preparation and other agreed requirements.]
3. Price and payment
{{payment}}
4. Changes and additional work
The parties will agree in writing to changes in scope, price or schedule before additional work begins.
5. Completion and concerns
[Specify acceptance criteria, any warranty, reporting and resolution process.]
6. Cancellation and termination
[Specify notice, cancellation terms, payments for completed work and applicable consumer rights.]
7. Other agreed terms
[Review insurance, liability, applicable law, dispute resolution and required disclosures with a qualified professional.]

${signature}`},
 {id:'recurring',name:'Recurring service agreement',category:'Agreements',body:`RECURRING SERVICE AGREEMENT — DRAFT
Business: {{business}}
Customer: {{customer}}
Start date: {{date}}
Location: {{location}}

Services and frequency: {{scope}}
Service schedule: {{schedule}}
Fees, billing frequency and payment terms: {{payment}}
Term and renewal: [Specify whether fixed-term or ongoing; disclose renewal and obtain required consent.]
Changes, skipped visits and access: [Specify arrangements.]
Cancellation and notice: [Specify how to cancel, any permitted fees, applicable consumer rights and final billing.]
Service standards and concerns: [Specify agreed standards and resolution.]
Other terms: [Review local legal requirements.]

${signature}`},
 {id:'subcontractor',name:'Subcontractor agreement',category:'Agreements',body:`SUBCONTRACTOR AGREEMENT — DRAFT
Hiring business: {{business}}
Subcontractor: {{customer}}
Effective date: {{date}}
Work location: {{location}}

Scope and deliverables: {{scope}}
Schedule and milestones: {{schedule}}
Compensation and invoicing: {{payment}}
Equipment, materials and expenses: [Specify responsibilities.]
Quality, safety and site requirements: [Specify requirements.]
Licenses, insurance and permits: [Specify and verify requirements.]
Confidentiality and ownership of work: [Specify agreed terms.]
Changes, termination and dispute resolution: [Specify terms.]
Worker classification: [Have the actual working relationship reviewed under applicable employment and tax law. A label alone does not establish independent contractor status.]

${signature}`},
 {id:'change',name:'Work change order',category:'Job documents',body:`WORK CHANGE ORDER — DRAFT
Business: {{business}}
Customer: {{customer}}
Date: {{date}}
Job location: {{location}}
Original agreement / job reference: [Reference]

Proposed change: {{scope}}
Reason for change: [Reason]
Revised schedule: {{schedule}}
Price adjustment and revised payment terms: {{payment}}
Effect on original work: [Identify affected terms.]
Approval: [Obtain appropriate approval before changed work begins.]

${signature}`},
 {id:'completion',name:'Job completion acknowledgment',category:'Job documents',body:`JOB COMPLETION ACKNOWLEDGMENT — DRAFT
Business: {{business}}
Customer: {{customer}}
Date: {{date}}
Location: {{location}}

Work completed: {{scope}}
Completion date: {{schedule}}
Remaining items / concerns: [List items and resolution dates.]
Final payment status: {{payment}}
Acknowledgment: [Record what has been inspected or accepted. Do not imply waiver of statutory rights.]

${signature}`},
 {id:'workorder',name:'Employee work order',category:'Job documents',body:`EMPLOYEE WORK ORDER
Business: {{business}}
Assigned employee or crew: {{customer}}
Date: {{date}}
Location: {{location}}

Tasks: {{scope}}
Schedule: {{schedule}}
Required materials and equipment: [List]
Safety checks and site instructions: [List]
Completion checklist: [List]
Issues to report to supervisor: [List]
Supervisor review: __________________
Employee acknowledgment: __________________`},
 {id:'onboarding',name:'New employee onboarding checklist',category:'Employee forms',body:`NEW EMPLOYEE ONBOARDING CHECKLIST
Business: {{business}}
Employee: {{customer}}
Start date: {{date}}
Work location: {{location}}

[ ] Confirm required hiring and payroll documentation through authorized systems.
[ ] Review workplace policies, safety procedures and reporting channels.
[ ] Provide role-specific training: {{scope}}
[ ] Review work schedule: {{schedule}}
[ ] Confirm equipment, system access and supervisor contacts.
[ ] Review training progress and schedule follow-up.
Employee: __________________
Supervisor: __________________
Date: __________________`},
 {id:'incident',name:'Incident report',category:'Employee forms',body:`INCIDENT REPORT
Business: {{business}}
Reported by: {{customer}}
Date: {{date}}
Location: {{location}}

Description of incident (facts only): {{scope}}
Time and sequence: {{schedule}}
Immediate actions taken: [Describe.]
Witnesses: [Record only necessary information.]
Follow-up actions and responsible person: [Describe.]
Supervisor review: __________________
Keep confidential; use required reporting channels where applicable.`}
,
 {"id":"lawn","name":"Lawn care and landscaping agreement","category":"Lawn & landscaping","body":"LAWN CARE AND LANDSCAPING AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nProperty and service boundaries: [Identify lawn areas, beds, obstacles and excluded areas.]\n\nService frequency and standards: [Mowing height, edging, clipping cleanup and seasonal tasks.]\n\nWeather and growing conditions: [Agree on rescheduling, skipped visits and seasonal changes.]\n\nMaterials and treatments: [Identify approved products, application responsibility, and applicable qualifications.]\n\nSite access: [Gate access, pets, irrigation, and hidden hazards.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"cleaning-home","name":"Residential cleaning agreement","category":"Cleaning","body":"RESIDENTIAL CLEANING AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nRooms and cleaning checklist: [List included rooms, surfaces and tasks.]\n\nDeep cleaning and exclusions: [Identify add-ons and excluded hazardous or specialty tasks.]\n\nAccess and household responsibilities: [Keys, pets, valuables, utilities and supplies.]\n\nService quality and concerns: [Agree on reporting and resolution procedures.]\n\nRescheduling and cancellation: [Specify notice and any permitted fees.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"cleaning-commercial","name":"Commercial cleaning agreement","category":"Cleaning","body":"COMMERCIAL CLEANING AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nFacility and scope checklist: [Areas, task frequencies and service standards.]\n\nAccess and security: [Authorized entry, keys, alarm procedures and confidential areas.]\n\nSupplies and equipment: [Identify which party provides consumables and equipment.]\n\nQuality checks and communication: [Inspection schedule and designated contacts.]\n\nSafety and special materials: [Specify excluded tasks and qualified handling requirements.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"remodel","name":"Construction and remodeling agreement","category":"Construction & trades","body":"CONSTRUCTION AND REMODELING AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nPlans and specifications: [Attach approved drawings, measurements and materials.]\n\nPermits and inspections: [Identify responsible parties and verify licensing requirements.]\n\nMilestones and payment schedule: [Define deliverables and any legally required deposit limitations.]\n\nSite conditions and changes: [Address unforeseen conditions and written change orders.]\n\nCompletion and warranty: [Define inspection, punch list, warranty and required notices.]\n\nRequired consumer notices: [Review jurisdiction-specific contract requirements, cancellation rights and lien notices.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"handyman","name":"Handyman service agreement","category":"Construction & trades","body":"HANDYMAN SERVICE AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nTask checklist and limits: [List individual repairs, exclusions and tasks requiring licensed trades.]\n\nMaterials: [Identify supplied parts, approved substitutions and reimbursement.]\n\nAccess and safety: [Describe access, utilities and known hazards.]\n\nAdditional work: [Obtain written approval for scope or price changes.]\n\nCompletion: [Agree on inspection, limitations and applicable warranty terms.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"painting","name":"Painting service agreement","category":"Construction & trades","body":"PAINTING SERVICE AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nSurfaces and preparation: [Identify surfaces, repairs, masking and preparation methods.]\n\nCoatings and finish: [Specify product, color, sheen and agreed coverage.]\n\nSite protection: [Describe furniture movement, protection and cleanup responsibilities.]\n\nConditions and hazards: [Address weather, drying, ventilation and any regulated hazardous material work.]\n\nCompletion standards: [Agree on inspection, touch-ups and warranty terms.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"pressure","name":"Pressure washing agreement","category":"Exterior maintenance","body":"PRESSURE WASHING AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nSurfaces and scope: [Identify surfaces, dimensions and excluded areas.]\n\nSurface condition and method: [Assess suitability, existing damage and agreed cleaning method.]\n\nWater and access: [Identify water supply, drainage, access and property protection.]\n\nEnvironmental and safety controls: [Specify applicable runoff, chemical and site requirements.]\n\nResults and completion: [Set reasonable expectations, inspection and concerns procedure.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"hvac","name":"HVAC maintenance agreement","category":"Property maintenance","body":"HVAC MAINTENANCE AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nEquipment inventory: [List equipment models, locations and service intervals.]\n\nMaintenance checklist: [Identify included inspections, cleaning and replacement consumables.]\n\nRepairs and exclusions: [Separate routine maintenance from repairs requiring additional approval.]\n\nQualifications and safety: [Verify required credentials, permits and safe servicing procedures.]\n\nBreakdown response: [Specify response expectations, availability and any exclusions.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"},
 {"id":"property","name":"Property maintenance agreement","category":"Property maintenance","body":"PROPERTY MAINTENANCE AGREEMENT — DRAFT\nBusiness: {{business}}\nCustomer: {{customer}}\nEffective date: {{date}}\nService location: {{location}}\n\nScope of work: {{scope}}\nSchedule: {{schedule}}\nPrice and payment terms: {{payment}}\n\nProperties and responsibilities: [List locations and included routine maintenance.]\n\nInspection and work schedule: [Define inspection intervals and reporting.]\n\nUrgent work: [Agree on contact, approval thresholds and response expectations.]\n\nMaterials and outside contractors: [Identify approvals, costs and qualifications.]\n\nAccess and records: [Specify key handling, site access and maintenance documentation.]\n\nChanges and additional work: [Agree on written approval before changing scope, price or schedule.]\nCancellation, termination and other terms: [Review applicable legal requirements, consumer rights, insurance, liability and dispute procedures with a qualified professional.]\n\nBusiness representative: __________________  Date: __________\nOther party: __________________  Date: __________"}
].map(Object.freeze));

export function populateTemplate(id,values={}){
 const template=documentTemplates.find(t=>t.id===id);
 if(!template)throw Error('Unknown template');
 return populateTemplateBody(template.body,values);
}
export function populateTemplateBody(body,values={}){
 if(typeof body!=='string')throw Error('Invalid template');
 return body.replace(/\{\{([a-z]+)\}\}/g,(_,key)=>typeof values[key]==='string'&&values[key].trim()?values[key].trim():'['+key+']');
}
