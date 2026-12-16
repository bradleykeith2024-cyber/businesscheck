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
].map(Object.freeze));

export function populateTemplate(id,values={}){
 const template=documentTemplates.find(t=>t.id===id);
 if(!template)throw Error('Unknown template');
 return template.body.replace(/\{\{([a-z]+)\}\}/g,(_,key)=>typeof values[key]==='string'&&values[key].trim()?values[key].trim():'['+key+']');
}
