import test from 'node:test';
import assert from 'node:assert/strict';
import {TOUR_PREFERENCE_KEY,tourSteps,readTourChoice,saveTourChoice} from '../customer-tour.js';
const all=['tools','growth','customers','jobs','website','assistant'];
test('the guided tour is role-aware and excludes unavailable tools',()=>{
 assert.deepEqual(tourSteps('owner',all).map(s=>s.key),['tools','growth','customers','website','assistant']);
 assert.deepEqual(tourSteps('admin',all).map(s=>s.key),['tools','customers','assistant']);
 assert.deepEqual(tourSteps('member',all).map(s=>s.key),['tools','jobs','assistant']);
 assert.deepEqual(tourSteps('viewer',all).map(s=>s.key),['tools','assistant']);
 assert.deepEqual(tourSteps('unknown',all),[]);
 assert.deepEqual(tourSteps('owner',['assistant']).map(s=>s.key),['assistant']);
});
test('tour choice stores only a non-identifying local preference, and storage failures are safe',()=>{
 const values=new Map(),store={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
 assert.equal(readTourChoice(store),null);
 assert.equal(saveTourChoice(store,'unknown'),false);
 assert.equal(saveTourChoice(store,'skipped'),true);
 assert.equal(readTourChoice(store),'skipped');
 assert.equal(saveTourChoice(store,'completed'),true);
 assert.deepEqual([...values],[[TOUR_PREFERENCE_KEY,'completed']]);
 assert.equal(readTourChoice({getItem(){throw Error('blocked');}}),null);
 assert.equal(saveTourChoice({setItem(){throw Error('blocked');}},'completed'),false);
 assert.equal(saveTourChoice(null,'skipped'),false);
 values.set(TOUR_PREFERENCE_KEY,'invalid');
 assert.equal(readTourChoice(store),null);
});
