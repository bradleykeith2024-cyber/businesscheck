import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {hashAuthorizationState} from '../server-preparation/oidc-flow.js';
import {sessionHash} from '../server-preparation/sessions.js';
import {compileConsentManifest,currentConsentManifest,recordRegistrationIntent,provisionReviewedPublicAccount,recordCheckoutAcceptance,checkoutAcceptanceCurrent,purgeExpiredRegistrationIntents} from '../server-preparation/commercial-consent-proposal.js';
const origin='https://businesscheckai.com',issuer='https://accounts.google.com',now=1800000000;
const state='a'.repeat(64),browser='b'.repeat(64),session='c'.repeat(64);
const docs=Object.fromEntries(['terms','privacy','refund','cancellation','checkout'].map(k=>[k,'Fictional test document '+k+'\nNot customer terms.']));
const hash=s=>createHash('sha256').update(s).digest('hex');
const raw={release:'fictional-v1',documents:Object.fromEntries(Object.entries(docs).map(([k,v])=>[k,{version:'test-v1',sha256:hash(v)}]))};
const manifest=await compileConsentManifest(raw,docs);
const config={COMMERCIAL_CONSENT_REVIEWED:'true',COMMERCIAL_CONSENT_MANIFEST:JSON.stringify(raw),COMMERCIAL_CONSENT_MANIFEST_SHA256:manifest.digest,
 CUSTOMER_AUTH_ENABLED:'true',WORKSPACE_PRIVACY_ENABLED:'true',PUBLIC_CUSTOMER_ACCESS_ENABLED:'true',PUBLIC_REGISTRATION_ENABLED:'true',OIDC_LOGIN_ENABLED:'true',OIDC_ISSUER:issuer,
 OIDC_REDIRECT_URI:origin+'/api/auth-callback',OIDC_AUTHORIZATION_ENDPOINT:issuer+'/o/oauth2/v2/auth',OIDC_CLIENT_ID:'fixture',OIDC_CLIENT_SECRET:'fixture',REGISTRATION_RATE_SECRET:'x'.repeat(32),
 LIVE_CHECKOUT_ENABLED:'true',LIVE_TAX_MODE:'stripe_automatic_exclusive'};
const registrationBody={action:'CREATE_ACCOUNT',manifestDigest:manifest.digest,termsAccepted:true,privacyAcknowledged:true};
const checkoutBody={action:'START_MONTHLY_SUBSCRIPTION',manifestDigest:manifest.digest,termsAccepted:true,privacyAcknowledged:true,recurringAccepted:true,workspace:'w',plan:'business'};
const identity={issuer,subject:'fictional-id',email:'fictional@example.test',emailVerified:true};
function fixture(t,{proposal=true}={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 const folder=new URL('../database/',import.meta.url);
 for(const file of ['001_workspace.sql','002_commercial.sql','004_admin_review.sql','005_identity.sql','008_sessions_rate.sql','009_oidc_state.sql','026_payment_environment.sql'])sql.exec(readFileSync(new URL(file,folder),'utf8'));
 if(proposal)sql.exec(readFileSync(new URL('../server-preparation/commercial-consent-proposal.sql',import.meta.url),'utf8'));
 const statement=(query,args=[])=>({bind(...a){return statement(query,a)},execute(){
  const st=sql.prepare(query),before=sql.prepare('SELECT total_changes() AS n').get().n;
  const results=/\bRETURNING\b|^\s*SELECT/i.test(query)?st.all(...args):(st.run(...args),[]);
  return {success:true,results,meta:{changes:sql.prepare('SELECT total_changes() AS n').get().n-before}};},
  async run(){return this.execute()},async all(){return this.execute()},async first(){return sql.prepare(query).get(...args)??null}});
 const db={prepare:statement,async batch(stmts){sql.exec('BEGIN');try{const result=stmts.map(s=>s.execute());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
 const env={...config,DB:db},count=table=>sql.prepare('SELECT count(*) AS n FROM '+table).get().n;
 async function loginState(){
  sql.prepare('INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES(?,?,?,?,?)').run(await hashAuthorizationState(state),await hashAuthorizationState(browser),'d'.repeat(64),'e'.repeat(64),now+600);
 }
 async function markConsumed(){sql.prepare('DELETE FROM oidc_login_state WHERE state_hash=? AND browser_hash=?').run(await hashAuthorizationState(state),await hashAuthorizationState(browser));}
 const registerRequest=(host=origin,source=origin,path='/api/register-consent')=>new Request(host+path,{method:'POST',headers:{Origin:source}});
 const callback=(options={})=>new Request(origin+'/api/auth-callback?state='+(options.state??state)+'&code=fictional',{headers:{Cookie:'__Host-bc_login='+(options.browser??browser)}});
 const record=(over={})=>recordRegistrationIntent({env,request:registerRequest(),documentTexts:docs,body:registrationBody,state,browserToken:browser,intentId:'reg-intent',now,...over});
 const create=(over={})=>provisionReviewedPublicAccount({env,request:callback(),documentTexts:docs,identity,state,browserToken:browser,ids:{account:'a',workspace:'w'},now:now+10,...over});
 async function owner(){
  sql.exec("INSERT INTO accounts(id,email) VALUES('a','owner@example.test'),('other','other@example.test'); INSERT INTO workspaces(id,name) VALUES('w','Example'),('other-w','Other'); INSERT INTO memberships VALUES('w','a','owner'),('other-w','other','owner'),('w','other','member')");
  sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash(session),'a',now-60,now+1200);
  sql.prepare('INSERT INTO account_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(await sessionHash('1'.repeat(64)),'other',now-60,now+1200);
 }
 const checkoutRequest=(token=session,host=origin,source=origin,path='/api/checkout-live')=>new Request(host+path,{method:'POST',headers:{Origin:source,Cookie:'__Host-bc_session='+token}});
 const checkout=(over={})=>recordCheckoutAcceptance({env,request:checkoutRequest(),documentTexts:docs,body:checkoutBody,intentId:'checkout-intent',now,...over});
 const recheck=(over={})=>checkoutAcceptanceCurrent({env,request:checkoutRequest(),documentTexts:docs,intentId:'checkout-intent',workspace:'w',plan:'business',now:now+10,...over});
 return {sql,db,env,count,loginState,markConsumed,record,create,owner,checkout,recheck,registerRequest,callback,checkoutRequest};
}
test('exact document bytes and fixed catalog pin; default closed without reviewed configuration',async()=>{
 assert.ok(manifest.digest.match(/^[a-f0-9]{64}$/));
 assert.deepEqual(JSON.parse(manifest.json).catalog,{business:{amountMinor:1900,currency:'USD',cadence:'month',seats:5},business_plus:{amountMinor:4900,currency:'USD',cadence:'month',seats:20}});
 assert.equal((await currentConsentManifest(config,docs)).digest,manifest.digest);
 for(const x of [{...config,COMMERCIAL_CONSENT_REVIEWED:undefined},{...config,COMMERCIAL_CONSENT_REVIEWED:'false'},{...config,COMMERCIAL_CONSENT_MANIFEST_SHA256:'0'.repeat(64)}])assert.equal(await currentConsentManifest(x,docs),null);
 assert.equal(await currentConsentManifest(config,{...docs,terms:docs.terms+'x'}),null);
 assert.equal(await compileConsentManifest({...raw,extra:true},docs),null);
 assert.equal(await compileConsentManifest({...raw,documents:{...raw.documents,terms:{version:'test-v1',sha256:'1'.repeat(64)}}},docs),null);
});
test('registration needs exact affirmative terms/privacy at canonical same-origin POST and unexpired server state',async t=>{
 const f=fixture(t);await f.loginState();
 for(const patch of [
  {body:{...registrationBody,termsAccepted:false}},{body:{...registrationBody,privacyAcknowledged:'true'}},{body:{...registrationBody,manifestDigest:'1'.repeat(64)}},{body:{...registrationBody,extra:true}},
  {request:f.registerRequest('https://businesscheck-staging.pages.dev')},{request:f.registerRequest(origin,'https://evil.example')},{request:f.registerRequest(origin,origin,'/other')},
  {env:{...f.env,PUBLIC_REGISTRATION_ENABLED:'false'}},{env:{...f.env,COMMERCIAL_CONSENT_REVIEWED:'false'}},{browserToken:'0'.repeat(64)},{now:now+600}
 ])assert.equal((await f.record(patch)).accepted,false);
 assert.equal(f.count('commercial_registration_intents'),0);
 assert.deepEqual(await f.record(),{accepted:true});assert.equal(f.count('commercial_registration_intents'),1);
 assert.equal((await f.record({intentId:'different-intent'})).accepted,false);
 assert.equal(f.count('accounts'),0);assert.equal(f.count('commercial_acceptances'),0);
});
test('new account and exact registration receipt provision atomically only after verified one-time identity callback',async t=>{
 const f=fixture(t);await f.loginState();assert.equal((await f.record()).accepted,true);
 assert.equal((await f.create()).allowed,false); // OIDC state not consumed
 await f.markConsumed();
 for(const patch of [{identity:{...identity,emailVerified:false}},{identity:{...identity,issuer:'https://wrong.example'}},{request:f.callback({browser:'0'.repeat(64)})},{documentTexts:{...docs,privacy:'changed'}},{now:now+600}])assert.equal((await f.create(patch)).allowed,false);
 assert.equal(f.count('accounts'),0);
 assert.deepEqual(await f.create(),{created:true,allowed:true,accountId:'a',workspaceId:'w'});
 assert.equal(f.count('accounts'),1);assert.equal(f.count('account_identities'),1);assert.equal(f.count('workspaces'),1);assert.equal(f.count('memberships'),1);
 const row=f.sql.prepare('SELECT * FROM commercial_acceptances').get();
 assert.equal(row.purpose,'registration');assert.equal(row.account_id,'a');assert.equal(row.workspace_id,'w');assert.equal(row.manifest_digest,manifest.digest);assert.equal(row.manifest_json,manifest.json);assert.equal(row.accepted_at,now);assert.equal(row.recorded_at,now+10);assert.equal(row.plan_key,null);
 assert.equal(f.count('commercial_registration_intents'),0);
 assert.equal((await f.create({ids:{account:'b',workspace:'z'}})).allowed,false);assert.equal(f.count('commercial_acceptances'),1);
 assert.throws(()=>f.sql.exec("UPDATE commercial_acceptances SET manifest_digest='fake'"));
 assert.throws(()=>f.sql.exec('DELETE FROM commercial_acceptances'));
});
test('registration receipt write failure rolls back all account/workspace data',async t=>{
 const f=fixture(t);await f.loginState();await f.record();await f.markConsumed();
 f.sql.exec("CREATE TRIGGER forced_failure BEFORE INSERT ON commercial_acceptances BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
 assert.equal((await f.create()).allowed,false);
 for(const table of ['accounts','workspaces','memberships','account_identities','commercial_acceptances'])assert.equal(f.count(table),0);
 assert.equal(f.count('commercial_registration_intents'),1);
});
test('returning verified identity never gains inferred acceptance or duplicate account',async t=>{
 const f=fixture(t);await f.owner();f.sql.prepare('INSERT INTO account_identities(issuer,subject,account_id) VALUES(?,?,?)').run(identity.issuer,identity.subject,'a');
 await f.loginState();await f.record();await f.markConsumed();
 assert.equal((await f.create({ids:{account:'new',workspace:'new-w'}})).allowed,false);
 assert.equal(f.count('accounts'),2);assert.equal(f.count('commercial_acceptances'),0);
});
test('expired temporary registration proof can be purged without touching durable records',async t=>{
 const f=fixture(t);await f.loginState();await f.record();await f.markConsumed();
 assert.equal(await purgeExpiredRegistrationIntents(f.db,now+599).then(r=>r.meta.changes),0);
 assert.equal(await purgeExpiredRegistrationIntents(f.db,now+600).then(r=>r.meta.changes),1);
 assert.equal((await f.create()).allowed,false);assert.equal(f.count('accounts'),0);
});
test('checkout requires explicit recurring acceptance, exact prices and verified current workspace owner',async t=>{
 const f=fixture(t);await f.owner();
 for(const patch of [
  {body:{...checkoutBody,recurringAccepted:false}},{body:{...checkoutBody,termsAccepted:'true'}},{body:{...checkoutBody,privacyAcknowledged:false}},{body:{...checkoutBody,plan:'professional'}},
  {body:{...checkoutBody,workspace:'other-w'}},{body:{...checkoutBody,amountMinor:1}},{body:{...checkoutBody,manifestDigest:'f'.repeat(64)}},{body:{...checkoutBody,intentId:'client'}},
  {request:f.checkoutRequest('1'.repeat(64))},{request:f.checkoutRequest('0'.repeat(64))},{request:f.checkoutRequest(session,origin,'https://other.example')},{request:f.checkoutRequest(session,origin,origin,'/other')},
  {env:{...f.env,LIVE_CHECKOUT_ENABLED:'false'}},{env:{...f.env,LIVE_TAX_MODE:'reviewed_no_collection'}},{env:{...f.env,COMMERCIAL_CONSENT_REVIEWED:'false'}}
 ])assert.equal((await f.checkout(patch)).accepted,false);
 assert.equal(f.count('commercial_acceptances'),0);assert.equal(await f.recheck(),false);
 assert.deepEqual(await f.checkout(),{accepted:true});assert.equal(await f.recheck(),true);
 const row=f.sql.prepare('SELECT * FROM commercial_acceptances').get();
 assert.equal(row.amount_minor,1900);assert.equal(row.plan_key,'business');assert.equal(row.cadence,'month');assert.equal(row.purpose,'checkout');assert.equal(row.currency,'USD');assert.equal(row.manifest_digest,manifest.digest);
 assert.equal((await f.checkout()).accepted,false);assert.equal(f.count('commercial_acceptances'),1); // repeat cannot create another record
 assert.equal(await f.recheck({intentId:'different'}),false);assert.equal(await f.recheck({plan:'business_plus'}),false);assert.equal(await f.recheck({workspace:'other-w'}),false);assert.equal(await f.recheck({now:now+600}),false);
 assert.equal(await f.recheck({documentTexts:{...docs,checkout:docs.checkout+'changed'}}),false);
 assert.deepEqual(await f.checkout({body:{...checkoutBody,plan:'business_plus'},intentId:'pro-intent'}),{accepted:true});
 assert.equal(f.sql.prepare("SELECT amount_minor FROM commercial_acceptances WHERE intent_id='pro-intent'").get().amount_minor,4900);
});
test('policy version change requires a new explicit checkout acceptance',async t=>{
 const f=fixture(t);await f.owner();assert.equal((await f.checkout()).accepted,true);
 const nextDocs={...docs,refund:docs.refund+' new revision'},nextRaw={...raw,release:'fictional-v2',documents:{...raw.documents,refund:{version:'test-v2',sha256:hash(nextDocs.refund)}}};
 const next=await compileConsentManifest(nextRaw,nextDocs),env={...f.env,COMMERCIAL_CONSENT_MANIFEST:JSON.stringify(nextRaw),COMMERCIAL_CONSENT_MANIFEST_SHA256:next.digest};
 assert.equal(await f.recheck({env,documentTexts:nextDocs}),false);
 assert.equal((await f.checkout({env,documentTexts:nextDocs,intentId:'second'})).accepted,false);
 assert.equal((await f.checkout({env,documentTexts:nextDocs,intentId:'second',body:{...checkoutBody,manifestDigest:next.digest}})).accepted,true);
 assert.equal(await f.recheck({env,documentTexts:nextDocs,intentId:'second'}),true);
 assert.equal(f.count('commercial_acceptances'),2);
});
test('revoked session, removed owner, and paid restrictions block checkout receipt or subsequent reuse',async t=>{
 const f=fixture(t);await f.owner();assert.equal((await f.checkout()).accepted,true);
 f.sql.prepare("UPDATE account_sessions SET revoked_at=? WHERE account_id='a'").run(now+1);
 assert.equal(await f.recheck(),false);assert.equal((await f.checkout({intentId:'revoked',now:now+1})).accepted,false);
 f.sql.exec("UPDATE account_sessions SET revoked_at=NULL WHERE account_id='a'; UPDATE memberships SET role='member' WHERE account_id='a' AND workspace_id='w'");
 assert.equal(await f.recheck(),false);assert.equal((await f.checkout({intentId:'member'})).accepted,false);
 f.sql.exec("UPDATE memberships SET role='owner' WHERE account_id='a' AND workspace_id='w'");
 f.sql.prepare("INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at,ends_at) VALUES('r','a','paid_cooldown','satisfaction_refund','other',?,?)").run(now,now+1000);
 assert.equal(await f.recheck(),false);assert.equal((await f.checkout({intentId:'restricted'})).accepted,false);
 assert.equal(f.count('commercial_acceptances'),1);
});
test('missing schema or sandbox marker denies all proposed acceptance paths',async t=>{
 const f=fixture(t,{proposal:false});await f.owner();await f.loginState();assert.equal((await f.record()).accepted,false);assert.equal((await f.checkout()).accepted,false);assert.equal(await f.recheck(),false);
 const s=fixture(t);await s.owner();await s.loginState();s.sql.exec("INSERT INTO payment_sandbox_environment VALUES (1,'https://businesscheck-staging.pages.dev','isolated_test_only')");
 assert.equal((await s.record()).accepted,false);assert.equal((await s.checkout()).accepted,false);assert.equal(s.count('commercial_acceptances'),0);
});
test('no provider calls are possible and consent evidence stores no email, cookie or raw browser state',async t=>{
 const f=fixture(t);await f.owner();
 t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected external call'));
 assert.equal((await f.checkout()).accepted,true);
 const row=JSON.stringify(f.sql.prepare('SELECT * FROM commercial_acceptances').get());
 assert.ok(!row.includes('owner@example.test'));assert.ok(!row.includes(session));assert.ok(!row.includes(browser));assert.ok(!row.includes(state));
});

test('lost registration batch acknowledgement fails closed without duplicating durable accepted account',async t=>{
 const f=fixture(t);await f.loginState();assert.equal((await f.record()).accepted,true);
 assert.throws(()=>f.sql.exec("UPDATE commercial_registration_intents SET intent_id='tampered'"));
 await f.markConsumed();
 const batch=f.db.batch.bind(f.db);
 f.db.batch=async stmts=>{await batch(stmts);throw Error('fictional response lost after commit');};
 assert.deepEqual(await f.create(),{created:false,allowed:false});
 assert.equal(f.count('accounts'),1);assert.equal(f.count('workspaces'),1);assert.equal(f.count('commercial_acceptances'),1);assert.equal(f.count('commercial_registration_intents'),0);
 f.db.batch=batch;
 assert.equal((await f.create({ids:{account:'second',workspace:'second'}})).allowed,false);
 assert.equal(f.count('accounts'),1);assert.equal(f.count('commercial_acceptances'),1);
 assert.equal(f.count('account_sessions'),0);
});

test('lost checkout receipt acknowledgment fails closed; only scoped read-only evidence remains',async t=>{
 const f=fixture(t);await f.owner();
 const prepare=f.db.prepare;
 f.db.prepare=(query,...args)=>{
  const stmt=prepare(query,...args);
  if(!query.includes('INSERT INTO commercial_acceptances'))return stmt;
  const bind=stmt.bind.bind(stmt);
  stmt.bind=(...params)=>{
   const bound=bind(...params),run=bound.run.bind(bound);
   bound.run=async()=>{await run();throw Error('fictional response lost after commit');};
   return bound;
  };
  return stmt;
 };
 assert.deepEqual(await f.checkout(),{accepted:false});assert.equal(f.count('commercial_acceptances'),1);
 f.db.prepare=prepare;
 assert.equal(await f.recheck(),true); // durable evidence only, not authorization to retry provider operation
 assert.equal(await f.recheck({request:f.checkoutRequest(session,origin,'https://other.example')}),false);
 assert.equal(await f.recheck({request:f.checkoutRequest(session,origin,origin,'/other')}),false);
 assert.equal((await f.checkout()).accepted,false);assert.equal(f.count('commercial_acceptances'),1);
});
