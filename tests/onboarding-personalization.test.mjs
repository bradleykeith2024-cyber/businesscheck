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
