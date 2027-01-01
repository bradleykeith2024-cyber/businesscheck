// Staging tax-refund completion installer core; no remote entrypoint or provider credentials.
// An independent protected operator adapter must demonstrate physical binding, recovery and a quiet window.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {MIGRATIONS,EXISTING_TABLES,STAGING_NAME} from './staging-upgrade-034.mjs';
export const CONFIRMATION='INSTALL isolated staging tax completion schema only';
const table='sandbox_tax_refund_completion_evidence',guard='sandbox_tax_completion_install_guard';
const baseTables=[...EXISTING_TABLES,'live_payment_risk_observations','live_payment_settlement_observations','live_refund_execution_attempts','checkout_tax_modes','subscription_tax_payments','sandbox_tax_refund_observations'].sort();
const replacement='tax_refund_completion_requires_review',added=['sandbox_tax_completion_evidence_guard','sandbox_tax_completion_evidence_no_update','sandbox_tax_completion_evidence_no_delete','sandbox_tax_completion_evidence_apply'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(v,msg)=>{if(!v)throw Error(msg);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const cleaned=s=>s.replace(/^\s*--[^\n]*$/gm,'').trim();
const normal=s=>cleaned(s??'').replace(/;\s*$/,'').replace(/\s+/g,' ').trim();
export function reviewedDdl(filename){
 const text=cleaned(readFileSync(new URL('../server-preparation/'+filename,import.meta.url),'utf8'));
 return text.split(/(?=^(?:CREATE (?:TABLE|TRIGGER)|DROP TRIGGER) )/m).map(x=>x.trim()).filter(Boolean);
}
const taxDdl=reviewedDdl('stripe-tax-ledger-proposal.sql');
const ddl=reviewedDdl('stripe-tax-sandbox-completion-proposal.sql');
const names=ddl.map(x=>x.match(/^(CREATE TABLE|CREATE TRIGGER|DROP TRIGGER) ([a-z_]+)\b/)?.slice(1).join(' '));
check(same(names,['CREATE TABLE '+table,'CREATE TRIGGER '+added[0],'CREATE TRIGGER '+added[1],'CREATE TRIGGER '+added[2],'DROP TRIGGER '+replacement,'CREATE TRIGGER '+replacement,'CREATE TRIGGER '+added[3]]),'Reviewed DDL structure changed; require separate installer review.');
const oldGuard=normal(taxDdl.find(x=>x.startsWith('CREATE TRIGGER '+replacement+'\n')));
check(oldGuard.length>100,'Missing baseline review guard.');
const newDefinitions=new Map(ddl.filter(x=>x.startsWith('CREATE ')).map(s=>[s.match(/^CREATE (?:TABLE|TRIGGER) ([a-z_]+)/)[1],normal(s)]));
const schemaSql="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name<>'d1_migrations' ORDER BY type,name";
const markerSql="SELECT id,origin,purpose FROM payment_sandbox_environment";
const marker=[{id:1,origin:'https://businesscheck-staging.pages.dev',purpose:'isolated_test_only'}];
async function rows(db,sql,...args){
 const stmt=db.prepare(sql),r=await (args.length?stmt.bind(...args):stmt).all();
 check(r?.success===true&&Array.isArray(r.results),'D1 query failed. Stop without retrying a write.');
 return r.results;
}
async function verifyIdentity(adapter,dbId){
 check(uuid.test(dbId??'')&&adapter?.bindingId===dbId,'Exact verified staging binding ID required.');
 const dbs=await adapter.list();
 check(Array.isArray(dbs),'Cannot verify database inventory.');
 const staging=dbs.filter(x=>x.name===STAGING_NAME),production=dbs.filter(x=>x.name==='businesscheck-production');
 check(staging.length===1&&staging[0].uuid===dbId&&production.length===1&&uuid.test(production[0].uuid??'')&&production[0].uuid!==dbId,'Distinct staging and production database required.');
}
async function state(db,installed,at){
 const history=(await rows(db,'SELECT name FROM d1_migrations ORDER BY id')).map(x=>x.name);
 check(same(history,MIGRATIONS),'Unexpected staging migration history.');
 const schema=(await rows(db,schemaSql)).map(x=>({...x,sql:normal(x.sql)}));
 const tables=schema.filter(x=>x.type==='table').map(x=>x.name).sort();
 check(same(tables,[...baseTables,...(installed?[table]:[])].sort()),'Unexpected staging table inventory.');
 const s=new Map(schema.map(x=>[x.name,x]));
 check(s.get(replacement)?.sql===(installed?newDefinitions.get(replacement):oldGuard),'Unexpected refund review guard definition.');
 for(const name of [table,...added])check(installed?s.get(name)?.sql===newDefinitions.get(name):!s.has(name),'Completion schema is not in the exact expected state.');
 for(const stmt of taxDdl.filter(x=>x.startsWith('CREATE TRIGGER ')&&!x.startsWith('CREATE TRIGGER '+replacement+'\n'))){
  const name=stmt.match(/^CREATE TRIGGER ([a-z_]+)/)?.[1];
  check(s.get(name)?.sql===normal(stmt),'Existing tax guard differs from reviewed baseline.');
 }
 check(same(await rows(db,markerSql),marker),'Exact staging marker required.');
 check((await rows(db,"SELECT COUNT(*) AS n FROM checkout_tax_modes WHERE environment<>'sandbox'"))[0]?.n===0,'Non-sandbox tax mode present.');
 check((await rows(db,'SELECT COUNT(*) AS n FROM account_sessions WHERE revoked_at IS NULL AND expires_at>?',at))[0]?.n===0,'Active staging sessions; arrange quiet window.');
 check((await rows(db,'SELECT COUNT(*) AS n FROM oidc_login_state WHERE expires_at>?',at))[0]?.n===0,'Active login state; arrange quiet window.');
 check((await rows(db,'PRAGMA foreign_key_check')).length===0,'Foreign key check failed.');
 const counts={};
 // D1 imposes a low limit on the number of compound SELECT terms. Use
 // independent scalar subqueries in a single ordinary row instead.
 for(let i=0;i<baseTables.length;i+=8){
  const names=baseTables.slice(i,i+8);
  const result=await rows(db,'SELECT '+names.map(name=>'(SELECT COUNT(*) FROM '+name+') AS '+name).join(', '));
  check(result.length===1&&names.every(name=>Number.isSafeInteger(result[0][name])&&result[0][name]>=0),'Unable to verify counts.');
  for(const name of names)counts[name]=result[0][name];
 }
 if(installed)check((await rows(db,'SELECT COUNT(*) AS n FROM '+table))[0]?.n===0,'New completion evidence must be empty.');
 // Count and bounded monetary/review aggregates only; no customer identifiers in a plan or log.
 const finances=await rows(db,`SELECT
 (SELECT COALESCE(SUM(gross_minor),0) FROM payment_ledger) gross,
 (SELECT COALESCE(SUM(refunded_minor),0) FROM payment_ledger) refunded,
 (SELECT COALESCE(SUM(gross_minor),0) FROM sandbox_tax_refund_observations) observed,
 (SELECT COUNT(*) FROM refund_reviews WHERE status='approved') approved,
 (SELECT COUNT(*) FROM refund_reviews WHERE status='completed') completed`);
 return {history,schema,counts,finances};
}
function baselineDigest(s){return hash(s);}
function validationTime(now){const t=Math.floor(now()/1000);check(Number.isSafeInteger(t)&&t>0,'Invalid time.');return t;}
async function verifyRecovery(adapter,now){
 const timestamp=new Date(now()-5000).toISOString(), bookmark=await adapter.bookmark(timestamp);
 check(typeof bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(bookmark),'Verified recent recovery bookmark required.');
 return timestamp;
}
export async function planStagingCompletion({dbId,adapter,now=Date.now}){
 await verifyIdentity(adapter,dbId);
 const stateBefore=await state(adapter.db,false,validationTime(now));
 const recoveryAt=await verifyRecovery(adapter,now);
 return {digest:baselineDigest(stateBefore),recoveryAt};
}
export async function installStagingCompletion({dbId,adapter,confirmation,planDigest,quietWindowVerified,now=Date.now}){
 check(confirmation===CONFIRMATION&&quietWindowVerified===true&&/^[a-f0-9]{64}$/.test(planDigest??''),'Explicit schema-only apply, independently verified quiet window and matching plan required.');
 await verifyIdentity(adapter,dbId);
 const db=adapter.db,at=validationTime(now),before=await state(db,false,at);
 check(baselineDigest(before)===planDigest,'Preflight changed; require new reviewed plan.');
 await verifyRecovery(adapter,now);
 check(baselineDigest(await state(db,false,validationTime(now)))===planDigest,'State changed after recovery check; stop.');
 // One D1 batch: assert baseline marker, matching migration history, exact schema,
 // quiet session state and row counts inside the transaction. No receipt rows,
 // review completion, provider reads, payments, permissions or feature flag changes.
 const stmts=[db.prepare('CREATE TABLE '+guard+'(ok INTEGER NOT NULL CHECK(ok=1))')];
 const assertSql=(predicate,...args)=>stmts.push(db.prepare('INSERT INTO '+guard+' SELECT CASE WHEN '+predicate+' THEN 1 ELSE 0 END').bind(...args));
 assertSql("(SELECT COUNT(*) FROM payment_sandbox_environment)=1 AND EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin=? AND purpose=?)",marker[0].origin,marker[0].purpose);
 assertSql("(SELECT group_concat(name,'|') FROM (SELECT name FROM d1_migrations ORDER BY id))=?",MIGRATIONS.join('|'));
 assertSql("(SELECT COUNT(*) FROM account_sessions WHERE revoked_at IS NULL AND expires_at>?)=0 AND (SELECT COUNT(*) FROM oidc_login_state WHERE expires_at>?)=0",at,at);
 assertSql("(SELECT COUNT(*) FROM checkout_tax_modes WHERE environment<>'sandbox')=0");
 // SQLite stores the original SQL; compare raw exact reviewed objects read
 // just before batch, including the legacy tax guard, rather than interpolating SQL.
 const rawSchema=await rows(db,schemaSql);
 check(same(rawSchema.map(x=>({...x,sql:normal(x.sql)})),before.schema),'Schema changed since preflight.');
 const schemaProofSql="SELECT json_group_array(json_array(type,name,tbl_name,sql)) AS proof FROM ("+schemaSql.replace(' ORDER BY',' AND name<>? ORDER BY')+")";
 const schemaProof=(await rows(db,schemaProofSql,guard))[0]?.proof;
 check(typeof schemaProof==='string'&&same(JSON.parse(schemaProof),rawSchema.map(x=>[x.type,x.name,x.tbl_name,x.sql])),'Cannot obtain exact schema proof.');
 assertSql('('+schemaProofSql.replace(' AS proof','')+')=?',guard,schemaProof);
 for(let i=0;i<baseTables.length;i+=6){
  const names=baseTables.slice(i,i+6);
  assertSql(names.map(name=>'(SELECT COUNT(*) FROM '+name+')=?').join(' AND '),...names.map(name=>before.counts[name]));
 }
 // Recheck the bounded monetary and review aggregates inside the same
 // transaction as the schema replacement, not just row counts.
 const totals=before.finances[0];
 assertSql(`(SELECT COALESCE(SUM(gross_minor),0) FROM payment_ledger)=?
 AND (SELECT COALESCE(SUM(refunded_minor),0) FROM payment_ledger)=?
 AND (SELECT COALESCE(SUM(gross_minor),0) FROM sandbox_tax_refund_observations)=?
 AND (SELECT COUNT(*) FROM refund_reviews WHERE status='approved')=?
 AND (SELECT COUNT(*) FROM refund_reviews WHERE status='completed')=?`,
 totals.gross,totals.refunded,totals.observed,totals.approved,totals.completed);
 for(const s of ddl)stmts.push(db.prepare(s));
 stmts.push(db.prepare('DROP TABLE '+guard));
 // A schema may have a large number of objects. D1 provider limits must be
 // demonstrated by the protected operator; never split this atomic batch.
 try{
  const result=await db.batch(stmts);
  check(Array.isArray(result)&&result.length===stmts.length&&result.every(r=>r.success===true),'Atomic apply result uncertain.');
 }catch{throw Error('Schema batch failed or response uncertain. Inspect read-only state and recovery; never automatically retry.');}
 const after=await state(db,true,validationTime(now));
 const unchanged=before.schema.filter(x=>x.name!==replacement);
 const remaining=after.schema.filter(x=>x.name!==replacement&&!newDefinitions.has(x.name));
 check(same(unchanged,remaining)&&same(before.counts,after.counts)&&same(before.finances,after.finances),'Post-install verification failed; inspect recovery, do not retry or restore automatically.');
 return {installed:true,digest:planDigest,rowsChanged:false};
}
