import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWebsite,buildWebsiteHtml,websiteExportChecklist} from '../website-builder-core.js';
test('download is static, restrictive and private until owner manually hosts it',()=>{
 const draft={...emptyWebsite(),name:'Fictional <business>',headline:'Service',description:'Example & test',services:['Cleaning'],email:'service@example.test'};
 assert.deepEqual(websiteExportChecklist(draft),{contentReady:true,serviceAreaPresent:false,publicContactPresent:true,externalLeadFormIncluded:false,publicationEnabled:false});
 for(const layout of ['classic','services','local']){
  const html=buildWebsiteHtml({...draft,layout});
  assert.match(html,/Content-Security-Policy/);assert.match(html,/form-action &apos;none&apos;/);assert.match(html,/default-src &apos;none&apos;/);
  assert.match(html,/name="referrer" content="no-referrer"/);assert.match(html,/Fictional &lt;business&gt;/);
  assert.match(html,/mailto:service@example.test/);assert.doesNotMatch(html,/<form|<script|<iframe|https?:\/\//i);
  const preview=buildWebsiteHtml({...draft,layout},{preview:true});assert.doesNotMatch(preview,/mailto:|tel:|sms:/);
 }
 assert.equal(websiteExportChecklist(emptyWebsite()).contentReady,false);
});
