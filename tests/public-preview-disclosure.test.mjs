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
test('welcome and account preview explain invite-only availability',()=>{
 const welcome=read('welcome.html'), login=read('login-preview.html');
 for(const text of ['fictional records only','Public registration and payments are not yet open','AI in invited cloud workspaces remains unavailable until enabled'])assert.ok(welcome.includes(text),text);
 assert.ok(login.includes('href="/account.html"'));
 assert.ok(login.includes('Public registration is not open'));
 assert.ok(login.includes('<button disabled>Create free account'));
});