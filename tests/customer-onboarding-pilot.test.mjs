import {stagingChecks} from '../functions/api/staging-readiness.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {onboardingState,loadSavedMilestones} from '../customer-onboarding.js';
import {pilotEmailList,pilotAllowsIdentity,externalPilotEmailList,externalPilotConfiguration,verifiedPilotAdmission,pilotOptionalServiceFlags} from '../server-preparation/pilot-admission.js';
test('onboarding uses saved profile fields and does not require optional personal information',()=>{
 const profile={name:'Example Services',industry:'Landscaping',services:'Mowing'};
 assert.equal(onboardingState(profile,'owner').profileReady,true);
 for(const key of ['name','industry','services'])assert.equal(onboardingState({...profile,[key]:'  '},'owner').profileReady,false);
 assert.equal(onboardingState(null,'owner').profileReady,false);
});
test('onboarding guidance limits management actions to owners and admins',()=>{
 assert.deepEqual(onboardingState({},'owner').steps.map(s=>s.key),['profile','jobs','customers','quotes','finances','growth','goal','website','assistant']);
 assert.deepEqual(onboardingState({},'admin').steps.map(s=>s.key),['profile','jobs','customers','quotes','finances','assistant']);
 for(const role of ['member','viewer'])assert.deepEqual(onboardingState({},role).steps.map(s=>s.key),['jobs','assistant']);
 assert.equal(onboardingState({},'unknown'),null);
});
test('pilot admission accepts only explicitly enabled verified allowlisted identities',()=>{
 const env={CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["owner@example.test"]'};
 const identity={email:'Owner@example.test',emailVerified:true};
 assert.equal(pilotAllowsIdentity(identity,env),true);
 for(const patch of [{emailVerified:false},{email:'other@example.test'},{email:'owner+tag@example.test'},{email:'owner@example.test.evil'}])assert.equal(pilotAllowsIdentity({...identity,...patch},env),false);
 for(const patch of [{CUSTOMER_PILOT_ENABLED:'false'},{CUSTOMER_PILOT_EMAILS:'[]'},{CUSTOMER_PILOT_EMAILS:'not-json'},{CUSTOMER_PILOT_EMAILS:'["owner@example.test",null]'}])assert.equal(pilotAllowsIdentity(identity,{...env,...patch}),false);
});

test('staging launch diagnostics redact all private allowlist and credential values',()=>{
 const origin='https://businesscheck-staging.pages.dev';
 const env={CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["private@example.test","PRIVATE@example.test"]',PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'["opaque-admin-id"]',OIDC_CLIENT_ID:'private-client-id',OIDC_CLIENT_SECRET:'private-client-secret',STRIPE_TEST_SECRET:'sk_test_privateexample',STRIPE_TEST_WEBHOOK_SECRET:'whsec_privateexample',CUSTOMER_AI_ENABLED:'false',PAYMENT_SANDBOX_ENABLED:'false'};
 assert.equal(pilotEmailList(env).length,1);
 const d=stagingChecks(env,origin);
 assert.equal(d.pilot.invitedEmailCount,1);
 assert.equal(d.pilot.allowlistConfigured,true);
 assert.equal(d.pilot.feedbackAdminConfigured,true);
 assert.equal(d.pilot.optionalServiceFlags.customerAI,false);
 assert.equal(d.pilot.optionalServiceFlags.paymentSandbox,false);
 const serialized=JSON.stringify(d);
 for(const secret of ['private@example.test','opaque-admin-id','private-client-id','private-client-secret','sk_test_privateexample','whsec_privateexample'])assert.equal(serialized.includes(secret),false);
 const invalid=stagingChecks({...env,CUSTOMER_PILOT_EMAILS:'invalid',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'[null]'},origin);
 assert.equal(invalid.pilot.allowlistConfigured,false);
 assert.equal(invalid.pilot.invitedEmailCount,0);
 assert.equal(invalid.pilot.feedbackAdminConfigured,false);
});

test('separate external pilot admission is disabled by default and capped at three distinct addresses',async()=>{
 const origin='https://businesscheck-staging.pages.dev',request=new Request(origin+'/api/auth-callback');
 let markerReads=0;
 const DB={prepare(sql){assert.match(sql,/payment_sandbox_environment/);return {bind(){return {async first(){markerReads++;return {origin};}};}};}};
 const internal={email:'internal@example.test',emailVerified:true};
 const external={email:'EXTERNAL@example.test',emailVerified:true};
 const env={DB,CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["internal@example.test"]',CUSTOMER_EXTERNAL_PILOT_EMAILS:'["external@example.test","second@example.test","third@example.test"]',PAYMENT_SANDBOX_ORIGIN:origin,OIDC_REDIRECT_URI:origin+'/api/auth-callback',WORKSPACE_PRIVACY_ENABLED:'true'};
 assert.equal(await verifiedPilotAdmission(internal,env,request),true);
 assert.equal(await verifiedPilotAdmission(external,env,request),false);
 assert.equal(markerReads,0);
 const enabled={...env,CUSTOMER_EXTERNAL_PILOT_ENABLED:'true'};
 assert.equal(externalPilotConfiguration(enabled,origin).admissionConfigured,true);
 assert.equal(externalPilotEmailList(enabled).length,3);
 assert.equal(await verifiedPilotAdmission(external,enabled,request),true);
 assert.equal(markerReads,1);
 assert.equal(await verifiedPilotAdmission({email:'uninvited@example.test',emailVerified:true},enabled,request),false);
 assert.equal(await verifiedPilotAdmission({...external,emailVerified:false},enabled,request),false);
 for(const raw of ['not-json','null','[null]','["external@example.test","EXTERNAL@example.test"]','["external@example.test","INTERNAL@example.test"]','["external@example.test","a@example.test","b@example.test","c@example.test"]']){
  const invalid={...enabled,CUSTOMER_EXTERNAL_PILOT_EMAILS:raw};
  assert.equal(externalPilotEmailList(invalid),null);
  assert.equal(externalPilotConfiguration(invalid,origin).allowlistValid,false);
  assert.equal(await verifiedPilotAdmission(external,invalid,request),false);
  assert.equal(await verifiedPilotAdmission(internal,invalid,request),true);
 }
 assert.equal(await verifiedPilotAdmission(external,{...enabled,CUSTOMER_EXTERNAL_PILOT_EMAILS:'[]'},request),false);
 assert.equal(await verifiedPilotAdmission(external,{...enabled,CUSTOMER_PILOT_EMAILS:'[]'},request),false);
 assert.equal(await verifiedPilotAdmission(external,{...enabled,CUSTOMER_EXTERNAL_PILOT_ENABLED:'TRUE'},request),false);
 assert.equal(markerReads,1);
 assert.equal(await verifiedPilotAdmission(external,{...enabled,DB:{prepare(){return {bind(){return {async first(){return null}}}}}}},request),false);
 assert.equal(await verifiedPilotAdmission(external,{...enabled,DB:{prepare(){throw Error('unavailable')}}},request),false);
 const other='https://businesscheck.pages.dev';
 assert.equal(await verifiedPilotAdmission(external,{...enabled,PAYMENT_SANDBOX_ORIGIN:other,OIDC_REDIRECT_URI:other+'/api/auth-callback'},new Request(other+'/api/auth-callback')),false);
 assert.equal(await verifiedPilotAdmission(external,enabled,new Request('https://preview.businesscheck-staging.pages.dev/api/auth-callback')),false);
});
test('external pilot sign-in fails closed if local safety prerequisites or optional service gates change',async()=>{
 const origin='https://businesscheck-staging.pages.dev',request=new Request(origin+'/api/auth-callback');
 const env={DB:{prepare(){throw Error('must not read marker for invalid configuration')}},CUSTOMER_AUTH_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',CUSTOMER_PILOT_ENABLED:'true',CUSTOMER_PILOT_EMAILS:'["internal@example.test"]',CUSTOMER_EXTERNAL_PILOT_ENABLED:'true',CUSTOMER_EXTERNAL_PILOT_EMAILS:'["external@example.test"]',PAYMENT_SANDBOX_ORIGIN:origin,OIDC_REDIRECT_URI:origin+'/api/auth-callback',WORKSPACE_PRIVACY_ENABLED:'true'};
 const identity={email:'external@example.test',emailVerified:true};
 const flags=['CUSTOMER_AI_ENABLED','PROTOTYPE_AI_ENABLED','WEBSITE_LEADS_ENABLED','WEBSITE_BOOKING_ENABLED','BOOKING_EMAIL_ENABLED','LEAD_EMAIL_ENABLED','PAYMENT_SANDBOX_ENABLED','PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED','PAYMENT_SANDBOX_INSPECTION_ENABLED','PAYMENT_SANDBOX_ADMIN_ENABLED','PAYMENT_SANDBOX_TIPS','PAYMENT_SANDBOX_RECOVERY_ENABLED'];
 for(const flag of flags){
  const invalid={...env,[flag]:'true'};
  assert.equal(externalPilotConfiguration(invalid,origin).optionalServicesPaused,false,flag);
  assert.equal(await verifiedPilotAdmission(identity,invalid,request),false,flag);
 }
 for(const patch of [{WORKSPACE_PRIVACY_ENABLED:'false'},{CUSTOMER_AUTH_ENABLED:'false'},{CUSTOMER_PILOT_ENABLED:'false'},{OIDC_LOGIN_ENABLED:'false'},{PAYMENT_SANDBOX_ORIGIN:'https://other.example.test'},{OIDC_REDIRECT_URI:origin+'/wrong'},{PILOT_FEEDBACK_ENABLED:'true'},{PILOT_FEEDBACK_ENABLED:'true',PILOT_FEEDBACK_ADMIN_ACCOUNTS:'[null]'}]){
  assert.equal(externalPilotConfiguration({...env,...patch},origin).admissionConfigured,false);
  assert.equal(await verifiedPilotAdmission(identity,{...env,...patch},request),false);
 }
 const d=stagingChecks(env,origin);
 assert.equal(d.externalPilot.invitedEmailCount,1);
 assert.equal(d.externalPilot.limit,3);
 assert.equal(d.externalPilot.admissionConfigured,true);
 assert.deepEqual(d.pilot.optionalServiceFlags,pilotOptionalServiceFlags(env));
 assert.equal(JSON.stringify(d).includes('external@example.test'),false);
 assert.equal(JSON.stringify(d).includes('internal@example.test'),false);
 assert.equal(stagingChecks({...env,CUSTOMER_EXTERNAL_PILOT_EMAILS:'["a@example.test","b@example.test","c@example.test","d@example.test"]'},origin).externalPilot.admissionConfigured,false);
});

test('saved milestones verify records, not navigation or unsaved inputs',async()=>{
 const docs={customers:{records:[{id:'fictional',name:'Example Customer'}]},drafts:{},performance:{expenses:[{id:'x',date:'2026-12-22',category:'Other',amountCents:1000,description:'Fictional',createdAt:'2026-12-22T00:00:00Z'}]},growth:{version:1,autopilot:false,goal:{revenueCents:10000,date:'2027-12-22'},competitors:[],tasks:[]},website:{version:1,name:'Example',headline:'Service',area:'Local',description:'Fictional',services:['Cleaning'],phone:'202-555-0100',email:'',theme:'blue'}};
 const keys=[];const read=async(w,k)=>{assert.equal(w,'fictional-workspace');keys.push(k);return {payload:docs[k],revision:1};};
 const m=await loadSavedMilestones('fictional-workspace','owner',read,'2026-12-23');
 assert.deepEqual(m,{customers:true,quotes:false,finances:true,growth:false,goal:true,website:true});
 assert.ok(onboardingState({},'owner',m).steps.find(s=>s.key==='website').complete);
 keys.length=0;await loadSavedMilestones('fictional-workspace','admin',read);assert.deepEqual(keys,['customers','drafts','performance']);
 keys.length=0;assert.deepEqual(await loadSavedMilestones('fictional-workspace','member',read),{});assert.deepEqual(keys,[]);
 const missing=await loadSavedMilestones('fictional-workspace','owner',async()=>{throw Object.assign(Error(),{status:404});});
 assert.ok(Object.values(missing).every(v=>v===false));
 const failed=await loadSavedMilestones('fictional-workspace','owner',async()=>{throw Error('unavailable');});
 assert.ok(Object.values(failed).every(v=>v===null));
});

test('onboarding recognizes independently valid saved quotes without trusting malformed invoice or payment data',async()=>{
 const quote={id:'q1',customer:'Fictional customer',createdAt:'2026-12-22T00:00:00Z',items:[{description:'Fictional service',quantity:1,price:5000}],subtotal:5000,taxCents:0,total:5000};
 const invoice={...quote,id:'i1',quoteId:'q1',status:'issued',paidCents:5000,payments:[]}; // invalid payment sum
 const read=financial=>async(w,k)=>{
  assert.equal(w,'fictional-workspace');
  if(k==='drafts')return {revision:1,payload:financial};
  if(k==='performance')return {revision:1,payload:{expenses:[]}};
  throw Object.assign(Error('not found'),{status:404});
 };
 const badInvoice=await loadSavedMilestones('fictional-workspace','admin',read({quotes:[quote],invoices:[invoice]}),'2026-12-28');
 assert.deepEqual(badInvoice,{customers:false,quotes:true,finances:null});
 for(const quotes of [[{...quote,total:1}],[quote,quote],null,{},Array.from({length:101},(_,i)=>({...quote,id:'q'+i}))]){
  const result=await loadSavedMilestones('fictional-workspace','admin',read({quotes,invoices:[invoice]}),'2026-12-28');
  assert.equal(result.quotes,null);assert.equal(result.finances,null);
 }
 for(const financial of [{invoices:[invoice]},{quotes:[],invoices:[invoice]}]){
  const result=await loadSavedMilestones('fictional-workspace','admin',read(financial),'2026-12-28');
  assert.equal(result.quotes,false);assert.equal(result.finances,null);
 }
 const validPayment={...invoice,payments:[{amountCents:5000,recordedAt:'2026-12-22T00:00:00Z'}]};
 const valid=await loadSavedMilestones('fictional-workspace','admin',read({quotes:[quote],invoices:[validPayment]}),'2026-12-28');
 assert.deepEqual(valid,{customers:false,quotes:true,finances:true});
});
