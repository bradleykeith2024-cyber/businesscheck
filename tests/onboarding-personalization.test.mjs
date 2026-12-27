import test from 'node:test';
import assert from 'node:assert/strict';
import {onboardingChoices,validOnboardingAnswers,onboardingAnswer,onboardingRecommendation} from '../onboarding-personalization.js';

test('legacy profiles and any subset of optional answers remain valid',()=>{
 assert.equal(validOnboardingAnswers({name:'Fictional business',industry:'Lawn care'}),true);
 for(const [key,{options}] of Object.entries(onboardingChoices)){
  assert.equal(validOnboardingAnswers({[key]:''}),true);
  for(const [value] of options){
   assert.equal(validOnboardingAnswers({[key]:value}),true);
   assert.equal(onboardingAnswer({[key]:value},key),value);
  }
  for(const value of [null,false,123,[],{},'Private customer name, email@example.test']){
   assert.equal(validOnboardingAnswers({[key]:value}),false);
   assert.equal(onboardingAnswer({[key]:value},key),'');
  }
 }
 for(const invalid of [null,[],false,''])assert.equal(validOnboardingAnswers(invalid),false);
});
test('suggestions stay within authorized visible tools and never require answers',()=>{
 const all=['customers','quotes','finances','jobs','website','growth'];
 assert.equal(onboardingRecommendation({},'owner',all),null);
 assert.equal(onboardingRecommendation({biggestChallenge:'website',desiredOutcome:'jobs'},'owner',all),'website');
 assert.equal(onboardingRecommendation({biggestChallenge:'website',desiredOutcome:'jobs'},'admin',all),'jobs');
 assert.equal(onboardingRecommendation({biggestChallenge:'website'},'owner',['jobs']),null);
 assert.equal(onboardingRecommendation({businessStage:'starting'},'owner',all),'customers');
 assert.equal(onboardingRecommendation({customerCountBand:'none'},'owner',['quotes']),'quotes');
 assert.equal(onboardingRecommendation({businessStage:'team'},'admin',all),'jobs');
 for(const role of ['member','viewer','unknown'])assert.equal(onboardingRecommendation({biggestChallenge:'jobs'},role,all),null);
 assert.equal(onboardingRecommendation({biggestChallenge:'invalid',businessStage:'team'},'owner',all),null);
});

test('service industry starters use existing role-visible tools, with honest generic fallback',async()=>{
 const {industryStarterTools}=await import('../onboarding-personalization.js');
 const tools=['quotes','jobs','customers','estimate','contracts','campaigns','reports'];
 const examples=[['Cleaning','quotes'],['Lawn care','estimate'],['Contractor','estimate'],['Mobile detailing','customers'],['HVAC','jobs'],['Hair salon','jobs'],['Freelancer','quotes']];
 for(const [industry,first] of examples)assert.equal(industryStarterTools({industry},'owner',tools).tools[0].key,first);
 assert.deepEqual(industryStarterTools({industry:'  Lawn Care '},'admin',['quotes']),{name:'Lawn care & landscaping',tools:[{key:'quotes',label:'Quotes & invoices'}]});
 for(const industry of ['Retail','Restaurant','Ecommerce','Unknown business',''])assert.equal(industryStarterTools({industry},'owner',tools),null);
 for(const role of ['member','viewer','unknown'])assert.equal(industryStarterTools({industry:'Cleaning'},role,tools),null);
 assert.equal(industryStarterTools({industry:'HVAC'},'owner',[]),null);
});
