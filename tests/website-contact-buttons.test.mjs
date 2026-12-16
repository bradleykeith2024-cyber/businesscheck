import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeContactPhone,contactButtonConfig,buildContactEmbed} from '../website-contact-buttons.js';
test('normalizes US and international telephone numbers',()=>{
 assert.equal(normalizeContactPhone('(606) 555-0123'),'+16065550123');
 assert.equal(normalizeContactPhone('1-606-555-0123'),'+16065550123');
 assert.equal(normalizeContactPhone('+44 20 7946 0958'),'+442079460958');
 for(const value of ['javascript:alert(1)','6065550123 ext 1','123','+000000000','++16065550123',null])assert.throws(()=>normalizeContactPhone(value));
});
test('creates independently selectable calling and texting buttons',()=>{
 const options={phone:'6065550123'};
 assert.deepEqual(contactButtonConfig(options).buttons.map(b=>b.href),['tel:+16065550123','sms:+16065550123']);
 assert.equal(contactButtonConfig({...options,call:false}).buttons.length,1);
 assert.throws(()=>contactButtonConfig({...options,call:false,sms:false}));
 assert.ok(buildContactEmbed({...options,placement:'floating'}).includes('position:fixed'));
 assert.ok(!buildContactEmbed(options).includes('position:fixed'));
});
test('escapes labels and rejects arbitrary styles',()=>{
 const html=buildContactEmbed({phone:'6065550123',callLabel:'<script> & "Call"'});
 assert.ok(html.includes('&lt;script&gt; &amp; &quot;Call&quot;'));
 assert.ok(!html.includes('<script>'));
 assert.throws(()=>buildContactEmbed({phone:'6065550123',color:'red;position:fixed'}));
});
