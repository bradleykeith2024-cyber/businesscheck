import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {refundReserveReport,GUARANTEE_SECONDS} from '../server-preparation/refund-reserve.js';

const now=1766750400;
const iso=t=>new Date(t*1000).toISOString().replace('.000Z','Z');
function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const dir=new URL('../database/',import.meta.url);
 for(const f of readdirSync(dir).filter(n=>/^\d+_.*\.sql$/.test(n)).sort())sql.exec(readFileSync(new URL(f,dir),'utf8'));
 const DB={prepare(query){return {bind(...args){return {all:async()=>({success:true,results:sql.prepare(query).all(...args)})};}};}};
 function payment(id,{amount=100,refund=0,paid=now-GUARANTEE_SECONDS-1,status='succeeded',purpose='subscription',currency='USD',timestamp=iso(paid)}={}){
  sql.prepare('INSERT INTO payment_ledger(provider_payment_id,purpose,currency,gross_minor,refunded_minor,status,received_at) VALUES(?,?,?,?,?,?,?)').run(id,purpose,currency,amount,refund,status,timestamp);
 }
 function review(id,status){
  sql.prepare("INSERT INTO refund_reviews(id,provider_payment_id,reason_category,status) VALUES(?,?,'satisfaction',?)").run('r-'+id,id,status);
 }
 function dispute(id,observation,status,observed){
  sql.prepare("INSERT INTO payment_dispute_observations(event_id,dispute_id,payment_id,charge_id,amount_minor,currency,provider_status,event_at,observed_at) VALUES(?,?,?,?,50,'USD',?,?,?)")
   .run('e-'+id+'-'+observation,'d-'+id,id,'ch-'+id,status,observed,observed);
 }
 return {sql,DB,payment,review,dispute};
}
test('holds every confirmed subscription through the inclusive 14-day window; a later receipt is only a release candidate',async t=>{
 const {DB,payment}=fixture(t);
 payment('recent',{amount:3900,paid:now-5});
 payment('exact',{amount:1500,paid:now-GUARANTEE_SECONDS});
 payment('expired',{amount:7900});
 payment('future',{amount:200,paid:now+1});
 payment('bad',{amount:300,timestamp:'not a date'});
 payment('partial',{amount:900,refund:200,paid:now-5});
 payment('fully-refunded',{amount:1500,refund:1500});
 payment('tip',{amount:1000,purpose:'tip'});
 payment('pending',{amount:500,status:'pending'});
 payment('failed',{amount:500,status:'failed'});
 payment('other-currency',{amount:200,paid:now-1,currency:'EUR'});
 const result=await refundReserveReport(DB,now);
 assert.equal(result.guaranteeSeconds,14*86400);
 assert.equal(result.bankingVerified,false);assert.equal(result.fundsMoved,false);
 assert.deepEqual(result.groups,[
  {currency:'EUR',receiptCount:1,outstandingMinor:200,windowMinor:200,reviewMinor:0,unverifiedMinor:0,heldMinor:200,awaitingSettlementMinor:0,spendableMinor:null},
  {currency:'USD',receiptCount:6,outstandingMinor:14500,windowMinor:6100,reviewMinor:0,unverifiedMinor:500,heldMinor:6600,awaitingSettlementMinor:7900,spendableMinor:null}
 ]);
});
test('refund requests, disputed ledger status and unresolved dispute observations stay held after day 14',async t=>{
 const {DB,sql,payment,review,dispute}=fixture(t);
 for(const id of ['pending','approved','declined','completed','open-dispute','won-dispute','lost-dispute','prevented','conflicting','ledger-dispute'])payment(id,{status:id==='ledger-dispute'?'disputed':'succeeded'});
 review('pending','pending');review('approved','approved');review('declined','declined');review('completed','completed');
 dispute('open-dispute','1','needs_response',now-3);
 dispute('won-dispute','1','under_review',now-5);dispute('won-dispute','2','won',now-3);
 dispute('lost-dispute','1','lost',now-2);dispute('prevented','1','prevented',now-2);
 dispute('conflicting','1','under_review',now-1);dispute('conflicting','2','won',now-1);
 const before=sql.prepare('SELECT total_changes() AS count').get().count;
 const {groups:[g]}=await refundReserveReport(DB,now);
 assert.equal(g.outstandingMinor,1000);
 assert.equal(g.reviewMinor,800);
 assert.equal(g.awaitingSettlementMinor,200);
 assert.equal(g.heldMinor,800);
 assert.equal(g.spendableMinor,null);
 assert.equal(sql.prepare('SELECT total_changes() AS count').get().count,before);
});
test('empty ledger yields no currency groups, and invalid or uncertain storage fails closed',async t=>{
 const {DB}=fixture(t);
 assert.deepEqual((await refundReserveReport(DB,now)).groups,[]);
 for(const result of [{success:false,results:[]},{success:true,results:[{currency:'USD',receiptCount:1,outstandingMinor:100,windowMinor:100,reviewMinor:0,unverifiedMinor:0,awaitingSettlementMinor:100}]},
  {success:true,results:[{currency:'USD',receiptCount:1,outstandingMinor:100,windowMinor:100,reviewMinor:0,unverifiedMinor:0,awaitingSettlementMinor:-1}]}]){
  const fake={prepare:()=>({bind:()=>({all:async()=>result})})};
  await assert.rejects(refundReserveReport(fake,now));
 }
 await assert.rejects(refundReserveReport(DB,NaN));
});
test('sandbox refund form defaults to guarantee and offers feedback separately without requiring a reason',()=>{
 const html=readFileSync(new URL('../refund-sandbox.html',import.meta.url),'utf8');
 assert.match(html,/<select id="category"><option value="satisfaction" selected>/);
 assert.doesNotMatch(html,/Choose a reason/);
 assert.match(html,/No explanation or feedback is required/);
 assert.match(html,/<\/form><p id="optional-feedback" hidden>/);
});
