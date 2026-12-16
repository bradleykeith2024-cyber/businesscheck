import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleLeadEmail} from '../server-preparation/lead-email.js';
import {createWithdrawalToken,verifyWithdrawalToken,leadWithdrawalUrl} from '../server-preparation/lead-email-withdrawal.js';
import {leadEmailConfigured,deliverLeadEmail,processLeadEmails} from '../workers/lead-email-worker.js';
import {onRequestGet,onRequestPost} from '../functions/lead-email-opt-out/[token].js';
const now=1800000000,id='12345678-abcd-1234-abcd-123456789abc';
const env={LEAD_EMAIL_ENABLED:'true',WEBSITE_LEADS_ENABLED:'true',LEAD_EMAIL_FROM:'followups@example.test',RESEND_API_KEY:'test-only',LEAD_EMAIL_DAILY_LIMIT:'10',LEAD_EMAIL_PUBLIC_ORIGIN:'https://example.test',LEAD_WITHDRAWAL_SECRET:'test-secret-not-for-production-123456789'};
const row={id,revision:2,status:'contacted',name:'Sam',email:'sam@example.test',preferred_contact:'email',created_at:now-3*86400,updated_at:now-2*86400,consent_at:now-3*86400,withdrawn_at:null,workspace_enabled:1,page_enabled:1,business_name:'Example Business',slug:'example-business'};
test('only separately consenting, recent, due email leads qualify',()=>{
 assert.equal(eligibleLeadEmail(row,now),true);
 assert.equal(eligibleLeadEmail({...row,status:'quoted'},now),false);
 assert.equal(eligibleLeadEmail({...row,status:'quoted',updated_at:now-3*86400},now),true);
 for(const patch of [{status:'new'},{status:'closed'},{status:'won'},{withdrawn_at:now},{consent_at:null},{consent_at:now+1},{preferred_contact:'phone'},{workspace_enabled:0},{page_enabled:0},{email:'invalid'},{created_at:now-15*86400},{updated_at:now-10}])assert.equal(eligibleLeadEmail({...row,...patch},now),false);
});
test('configuration fails closed without credentials, cap or secure origin',()=>{
 assert.equal(leadEmailConfigured(env),true);
 for(const patch of [{LEAD_EMAIL_ENABLED:'false'},{WEBSITE_LEADS_ENABLED:'false'},{LEAD_WITHDRAWAL_SECRET:''},{RESEND_API_KEY:''},{LEAD_EMAIL_FROM:'invalid'},{LEAD_EMAIL_DAILY_LIMIT:'0'},{LEAD_EMAIL_DAILY_LIMIT:'1001'},{LEAD_EMAIL_PUBLIC_ORIGIN:'http://example.test'},{LEAD_EMAIL_PUBLIC_ORIGIN:'https://example.test/path'}])assert.equal(leadEmailConfigured({...env,...patch}),false);
});
test('withdrawal tokens are signed and reject tampering',async()=>{
 const token=await createWithdrawalToken(env,id);
 assert.equal(await verifyWithdrawalToken(env,token),id);
 assert.equal(await verifyWithdrawalToken(env,token.slice(0,-1)+(token.endsWith('0')?'1':'0')),null);
 assert.equal(await verifyWithdrawalToken({...env,LEAD_WITHDRAWAL_SECRET:'different-test-secret-123456789012345'},token),null);
 assert.equal(new URL(await leadWithdrawalUrl(env,id)).origin,'https://example.test');
});
test('opt-out GET never mutates data; POST requires same origin',async()=>{
 const token=await createWithdrawalToken(env,id),writes=[];
 const e={...env,DB:{prepare(sql){return {bind(...args){return {async run(){writes.push({sql,args});return {success:true};}};}};}}};
 const url=await leadWithdrawalUrl(env,id);
 assert.equal((await onRequestGet({env:e,params:{token}})).status,200);
 assert.equal(writes.length,0);
 assert.equal((await onRequestPost({env:e,params:{token},request:new Request(url,{method:'POST',headers:{Origin:'https://other.test'}})})).status,403);
 assert.equal(writes.length,0);
 assert.equal((await onRequestPost({env:e,params:{token},request:new Request(url,{method:'POST',headers:{Origin:'https://example.test'}})})).status,200);
 assert.match(writes[0].sql,/withdrawn_at IS NULL/);
 assert.equal(writes[0].args[1],id);
});
test('email includes a signed opt-out link and stable idempotency key',async()=>{
 const result=await deliverLeadEmail(env,row,now,async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(options.headers['Idempotency-Key'],'businesscheck/lead-followup/'+id);
  const payload=JSON.parse(options.body);
  assert.deepEqual(payload.to,[row.email]);
  assert.ok(payload.text.includes('https://example.test/lead-email-opt-out/'));
  assert.ok(payload.text.includes('https://example.test/quote/example-business'));
  return {ok:true,json:async()=>({id:'provider-1'})};
 });
 assert.deepEqual(result,{state:'accepted',providerId:'provider-1'});
});
test('provider rejection and ambiguous outcomes are distinguished',async()=>{
 for(const [status,state] of [[400,'failed'],[408,'uncertain'],[409,'uncertain'],[503,'uncertain']])assert.deepEqual(await deliverLeadEmail(env,row,now,async()=>({ok:false,status})),{state});
});
function fakeDB({claim=true,fresh=true}={}){
 const outcomes=[];
 const db={prepare(sql){return {bind(...args){return {
  async all(){return {success:true,results:[row]};},
  async first(){return fresh?row:null;},
  async run(){if(sql.startsWith('INSERT INTO lead_email_attempts')){assert.match(sql,/ON CONFLICT\(lead_id\) DO NOTHING/);return {success:true,meta:{changes:claim?1:0}};}if(sql.startsWith('UPDATE lead_email_attempts SET state=?'))outcomes.push(args);return {success:true,meta:{changes:1}};}
 };}};}};
 return {db,outcomes};
}
test('worker never sends when claim loses or consent is withdrawn before sending',async()=>{
 for(const [options,count] of [[{claim:false},0],[{fresh:false},1]]){
  const {db,outcomes}=fakeDB(options);
  assert.deepEqual(await processLeadEmails({...env,DB:db},{clock:()=>now,fetcher:()=>assert.fail('Unexpected send')}),{attempted:count});
  if(count)assert.equal(outcomes[0][0],'skipped');
 }
});
test('worker records provider acceptance after a successful claim',async()=>{
 const {db,outcomes}=fakeDB();let calls=0;
 assert.deepEqual(await processLeadEmails({...env,DB:db},{clock:()=>now,fetcher:async()=>{calls++;return {ok:true,json:async()=>({id:'provider-1'})};}}),{attempted:1});
 assert.equal(calls,1);
 assert.deepEqual(outcomes[0].slice(0,2),['accepted','provider-1']);
});
