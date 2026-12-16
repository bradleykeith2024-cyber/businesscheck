import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingEmailConfigured,bookingEmailPayload,sendBookingEmail} from '../server-preparation/booking-email.js';
import {processBookingEmails} from '../workers/booking-email-worker.js';

const now=Date.parse('2026-12-16T12:00:00Z')/1000;
const env={BOOKING_EMAIL_ENABLED:'true',RESEND_API_KEY:'test-only-key',BOOKING_EMAIL_FROM:'bookings@example.test',BOOKING_EMAIL_DAILY_LIMIT:'10'};
const row={id:'booking-1',name:'Sam',email:'sam@example.test',status:'confirmed',preferred_contact:'email',starts_at:now+3600,ends_at:now+7200,service:'Consultation',timezone:'America/New_York',business_name:'Example Business'};
const accepted=()=>({ok:true,json:async()=>({id:'provider-1'})});
test('sending is explicitly enabled and requires a sender and API key',()=>{
 assert.equal(bookingEmailConfigured(env),true);
 for(const patch of [{BOOKING_EMAIL_ENABLED:'false'},{RESEND_API_KEY:''},{BOOKING_EMAIL_FROM:'bad sender'}])assert.equal(bookingEmailConfigured({...env,...patch}),false);
});
test('payloads are transactional, use business time, and reject ineligible bookings',()=>{
 const payload=bookingEmailPayload(row,'confirmation',now,env.BOOKING_EMAIL_FROM);
 assert.deepEqual(payload.to,[row.email]);
 assert.match(payload.subject,/Appointment confirmed/);
 assert.match(payload.text,/7:00 AM EST|8:00 AM EST/);
 for(const patch of [{status:'cancelled'},{preferred_contact:'sms'},{email:'invalid'},{starts_at:now}])assert.throws(()=>bookingEmailPayload({...row,...patch},'confirmation',now,env.BOOKING_EMAIL_FROM));
 assert.throws(()=>bookingEmailPayload({...row,starts_at:now+86401},'reminder',now,env.BOOKING_EMAIL_FROM));
 assert.throws(()=>bookingEmailPayload(row,'marketing',now,env.BOOKING_EMAIL_FROM));
});
test('provider request has a stable idempotency key and no real network dependency',async()=>{
 const result=await sendBookingEmail(env,row,'confirmation',now,async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(options.headers['Idempotency-Key'],'businesscheck/booking/booking-1/confirmation');
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body).to,[row.email]);
  return accepted();
 });
 assert.deepEqual(result,{state:'accepted',providerId:'provider-1'});
});
test('ambiguous failures are marked uncertain, not automatically retried',async()=>{
 for(const status of [408,409,500,503])assert.deepEqual(await sendBookingEmail(env,row,'reminder',now,async()=>({ok:false,status})),{state:'uncertain'});
 assert.deepEqual(await sendBookingEmail(env,row,'reminder',now,async()=>({ok:false,status:400})),{state:'failed'});
 assert.deepEqual(await sendBookingEmail(env,row,'reminder',now,async()=>{throw Error('network');}),{state:'uncertain'});
 assert.deepEqual(await sendBookingEmail(env,row,'reminder',now,async()=>({ok:true,json:async()=>({})})),{state:'uncertain'});
});
function fakeDB({claim=true,fresh=true}={}){
 const outcomes=[],claims=[];
 const db={prepare(sql){return {bind(...args){return {
  async all(){assert.match(sql,/SELECT.*NOT EXISTS/);return {success:true,results:args.at(-1)==='confirmation'?[row]:[]};},
  async first(){assert.match(sql,/NOT EXISTS.*booking_contact_log/);return fresh?row:null;},
  async run(){
   if(sql.startsWith('INSERT INTO booking_email_attempts')){assert.match(sql,/ON CONFLICT\(request_id,kind\) DO NOTHING/);assert.match(sql,/COUNT\(\*\)/);claims.push(args);return {success:true,meta:{changes:claim?1:0}};}
   if(sql.startsWith('UPDATE booking_email_attempts SET state=?'))outcomes.push(args);
   return {success:true,meta:{changes:1}};
  }
 };}};}};
 return {db,outcomes,claims};
}
test('worker fails closed with disabled configuration or invalid daily cap',async()=>{
 const DB={prepare(){assert.fail('Database must not be accessed');}};
 for(const patch of [{BOOKING_EMAIL_ENABLED:'false'},{BOOKING_EMAIL_DAILY_LIMIT:'0'},{BOOKING_EMAIL_DAILY_LIMIT:'1.5'},{BOOKING_EMAIL_DAILY_LIMIT:'1001'},{BOOKING_EMAIL_DAILY_LIMIT:'NaN'}]){
  assert.deepEqual(await processBookingEmails({...env,DB,...patch},{now,fetcher:()=>assert.fail('Unexpected send')}),{attempted:0});
 }
});
test('worker skips a failed atomic claim and does not contact the provider',async()=>{
 const {db,outcomes,claims}=fakeDB({claim:false});
 assert.deepEqual(await processBookingEmails({...env,DB:db},{now,fetcher:()=>assert.fail('Unexpected send')}),{attempted:0});
 assert.equal(claims.length,1);
 assert.equal(claims[0].at(-1),10);
 assert.equal(outcomes.length,0);
});
test('worker rechecks eligibility immediately before sending',async()=>{
 const {db,outcomes}=fakeDB({fresh:false});
 assert.deepEqual(await processBookingEmails({...env,DB:db},{now,fetcher:()=>assert.fail('Unexpected send')}),{attempted:1});
 assert.equal(outcomes[0][0],'skipped');
});
test('worker records provider acceptance after a successful claim and recheck',async()=>{
 const {db,outcomes}=fakeDB();
 let calls=0;
 assert.deepEqual(await processBookingEmails({...env,DB:db},{now,fetcher:async()=>{calls++;return accepted();}}),{attempted:1});
 assert.equal(calls,1);
 assert.deepEqual(outcomes[0].slice(0,2),['accepted','provider-1']);
});
