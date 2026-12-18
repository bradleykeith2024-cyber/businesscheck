// Fictional records copied from the reviewed local recovery regression. No live IDs or provider calls.
import {createHash} from 'node:crypto';
const sessionHash=token=>createHash('sha256').update(token).digest('hex');
export function fictionalSeed(now){
 if(!Number.isSafeInteger(now)||now<=0)throw Error('Invalid fixture timestamp.');
 const token='a'.repeat(64),token2='b'.repeat(64),blockedToken='9'.repeat(64);
 return [
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['a','alice@example.test']],
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['b','bob@example.test']],
  ['INSERT INTO accounts(id,email) VALUES (?,?)',['blocked','blocked@example.test']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wa','Fictional A']],
  ['INSERT INTO workspaces(id,name) VALUES (?,?)',['wb','Fictional B']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wa','a']],
  ["INSERT INTO memberships(workspace_id,account_id,role) VALUES (?,?,'owner')",['wb','b']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','a','a']],
  ['INSERT INTO account_identities(issuer,subject,account_id) VALUES (?,?,?)',['https://identity.example.test','b','b']],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wa','customers','[{"name":"Fictional client A"}]',3]],
  ['INSERT INTO workspace_documents(workspace_id,document_key,payload,revision) VALUES (?,?,?,?)',['wb','customers','[{"name":"Fictional client B"}]',2]],
  ['INSERT INTO scheduled_jobs(id,workspace_id,title,scheduled_date,assigned_account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',['job','wa','Fictional service','2030-01-01','a',now,now]],
  ['INSERT INTO pilot_feedback(workspace_id,profile_completed,customer_test_completed,quote_test_completed,job_test_completed,ease,return_intent,payment_interest,blocker,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['wa',1,1,1,0,4,'yes','maybe','jobs',now]],
  ['INSERT INTO pilot_feedback(workspace_id,profile_completed,customer_test_completed,quote_test_completed,job_test_completed,ease,return_intent,payment_interest,blocker,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',['wb',1,0,0,0,2,'maybe','not_answered','navigation',now]],
  ['INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at,cancelled_at) VALUES (?,?,?,?,?)',['fictional-cancelled','wa','a',now-20,now-10]],
  ['INSERT INTO workspace_deletion_requests(id,workspace_id,requested_by,requested_at) VALUES (?,?,?,?)',['fictional-pending','wa','a',now]],
  ['INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',['fictional-payment','wa','subscription','usd',1000,'succeeded','2030-01-01','2030-01-01']],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[sessionHash(token),'a',now+3600,now]],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[sessionHash(token2),'b',now+3600,now]],
  ['INSERT INTO account_sessions(token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)',[sessionHash(blockedToken),'blocked',now+3600,now]],
  ['INSERT INTO fraud_reviews(id,account_id,evidence_ref,category,created_at) VALUES (?,?,?,?,?)',['fictional-confirmed','blocked','fictional-evidence-1','account_abuse',now-10]],
  ['INSERT INTO fraud_reviews(id,account_id,evidence_ref,category,created_at) VALUES (?,?,?,?,?)',['fictional-dismissed','b','fictional-evidence-2','account_abuse',now-10]],
  ['INSERT INTO fraud_review_decisions(review_id,actor_id,outcome,decided_at) VALUES (?,?,?,?)',['fictional-confirmed','fictional-platform-admin','confirmed',now]],
  ['INSERT INTO fraud_review_decisions(review_id,actor_id,outcome,decided_at) VALUES (?,?,?,?)',['fictional-dismissed','fictional-platform-admin','dismissed',now]],
  ['INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES (?,?,?,?,?)',['c'.repeat(64),'d'.repeat(64),'e'.repeat(64),'f'.repeat(64),now+600]]
 ];
}
function literal(value){
 if(value===null)return 'NULL';
 if(typeof value==='string')return "'"+value.replaceAll("'","''")+"'";
 if(Number.isSafeInteger(value))return String(value);
 throw Error('Unexpected fictional fixture value.');
}
export function fictionalSeedSql(now){
 return fictionalSeed(now).map(([statement,values])=>{
  if(!/^INSERT INTO [a-z_][a-z0-9_]*\(/i.test(statement)||statement.includes(';'))throw Error('Unexpected fixture statement.');
  let i=0;
  const sql=statement.replace(/\?/g,()=>literal(values[i++]));
  if(i!==values.length)throw Error('Fixture binding count mismatch.');
  return sql+';';
 }).join('\n');
}

