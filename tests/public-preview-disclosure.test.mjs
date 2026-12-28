import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
test('public dashboard distinguishes the local preview from invited customer accounts',()=>{
 const html=read('index.html');
 const notice=html.match(/<aside class="bc-preview-notice"[\s\S]*?<\/aside>/)?.[0];
 assert.ok(notice);
 for(const text of ['fictional records only','not synced to a customer account','Do not enter real customer details','Public registration and paid checkout are not open','href="/account.html"'])assert.ok(notice.includes(text),text);
 assert.ok(html.includes('Planned 14-Day Money-Back Guarantee'));
});
test('welcome and account pages direct visitors to the actual registration gate',()=>{
 const welcome=read('welcome.html'), login=read('login-preview.html');
 for(const text of ['Get started','/workspace-preview.html','Check current plan and AI availability'])assert.ok(welcome.includes(text),text);
 assert.doesNotMatch(welcome,/invitation-only pilot|pilot access|Public registration and payments are not yet open/);
 assert.ok(login.includes('href="/account.html"'));
 assert.ok(login.includes('when registration is available'));
 assert.match(read('account.html'),/api\/registration-status/);
});