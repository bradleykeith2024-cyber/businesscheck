// One-time schema initializer. No customer fixtures, application deployment or reset.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chmodSync,copyFileSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const TARGET='businesscheck-production';
export const CONFIRMATION='INITIALIZE_EMPTY_PRODUCTION_SCHEMA_ONLY';
export const MIGRATIONS=Object.freeze(["001_workspace.sql","002_commercial.sql","003_payment_ledger.sql","004_admin_review.sql","005_identity.sql","006_usage_guard.sql","007_atomic_guard.sql","008_sessions_rate.sql","009_oidc_state.sql","010_team_invitations.sql","011_scheduled_jobs.sql","012_signature_requests.sql","013_website_leads.sql","014_online_booking.sql","015_booking_contact_log.sql","016_booking_email_delivery.sql","017_lead_email_followups.sql","018_checkout_attempts.sql","019_initial_subscription_activation.sql","020_subscription_renewals.sql","021_subscription_notices.sql","022_satisfaction_refunds.sql","023_restriction_sessions.sql","024_fraud_reviews.sql","025_voluntary_tips.sql","026_payment_environment.sql","027_normal_cancellation_release.sql","028_customer_refund_requests.sql","029_payment_disputes.sql","030_checkout_expiry_recoveries.sql","031_pilot_feedback.sql","032_workspace_deletion_requests.sql"]);
const BLOB_HASHES=Object.freeze(["eb7b51217b4980c2ac37eebb9713b4c16514199d","5cafd57c9e7537ad6040bbfffccc2236172c9848","732293acdd88c6c7b22d0655b5c577a1bd628962","bff31ebcf063b0abe37749d3a1054f03a1e1a227","b92da1442ddba8276889437764db11eea2091dc8","a9fa3aa814a8da72a612e74367900ca70930db1a","f7d2aecf9338b4332e058cbc1ed38ee6beed96d8","fdd499fe12bd32d6656e9732c99905a6266d1e24","11eebf15cd7a9ecfb8663ecfb5876ccb8989e8ab","62bec15b864cd416f916cfb1dbb747a9212de77a","bec8575a1af478fb876e59f088532240170cacd2","66859bf3574a2f265fe1d4495350fa17cf661766","9518b12fc3a773d2990c1c62e038c0bc17845afb","bd35bb7c2d8652384095c4f90eeca3cf548f30c5","ea8b1bd7ffb6772b18cc77731bc9e8e88093dbab","bfa6e1aa984a00eb1e7b640a3286f8835fb57ec0","2d7ff106390a09bed56de71e873b93c71f0dc8b1","0a9e5c16966192e8168e44fd0b56935cab608f34","1f88b886a89fc7f525c4330d0bc3f9165bc05f3f","e3d59b76ed82e3d1d520df3f01982ae0a33a6049","f684de97a9d5c2fa2a53032a161c8fa5c77e783c","760549409027de448ddfc9617f069cbf094d8128","216b70955c810a1207f80e37fe629cce2e88aebf","00e992d662602db52da9b833a1b51b9fbb7532ae","5f0bebb82596188fb29690458844818814981045","40e8264745268b7af3786b113a130798cb6b5695","35ba14e7bcd9a80c9a947f56e73f0e1d0d3ec5c6","3f2280268511bd48516217d74e158fd3795cf6a3","bd285166ca9faa834ab940f73de166b2eac925ac","865d31b397f6d7a56139e0b006cc1f0e7a8be931","1a7ce44af42375c9048e390cdf00f706a7309470","425a6fdff12d84f504cb619fae8fa9b91551ed7b"]);
export const TABLES=Object.freeze(["account_identities","account_restrictions","account_sessions","accounts","admin_audit","billing_accounts","billing_events","booking_contact_log","booking_email_attempts","booking_email_settings","booking_requests","booking_settings","booking_slots","checkout_attempts","checkout_expiry_recoveries","customer_refund_requests","fraud_review_decisions","fraud_reviews","guarded_requests","initial_subscription_activations","lead_email_attempts","lead_email_permissions","lead_email_settings","memberships","oidc_login_state","payment_dispute_observations","payment_ledger","payment_sandbox_environment","pilot_feedback","platform_usage","refund_reviews","request_windows","satisfaction_refund_approvals","satisfaction_refund_completions","scheduled_jobs","signature_requests","subscription_notices","subscription_renewals","team_invitations","tip_attempts","tip_completions","usage_periods","usage_reservations","website_lead_pages","website_leads","workspace_deletion_requests","workspace_documents","workspaces"]);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(condition,message)=>{if(!condition)throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const QUERIES=Object.freeze({
 objects:"SELECT name,type FROM sqlite_schema WHERE name NOT IN ('_cf_KV','sqlite_sequence') ORDER BY name",
 tables:"SELECT name FROM sqlite_schema WHERE type='table' AND substr(name,1,7)<>'sqlite_' AND substr(name,1,4)<>'_cf_' ORDER BY name",
 history:'SELECT name FROM d1_migrations ORDER BY id',
 foreignKeys:'PRAGMA foreign_key_check',
 counts:'SELECT '+TABLES.map(t=>`(SELECT COUNT(*) FROM "${t}") AS "${t}"`).join(', ')
});
export function validateMigrationDirectory(dir){
 const names=readdirSync(dir).filter(name=>/^\d{3}_.*\.sql$/.test(name)).sort();
 check(same(names,MIGRATIONS),'Unexpected migration inventory; stop for schema review.');
 for(const [i,name] of names.entries()){
  const file=join(dir,name);
  check(lstatSync(file).isFile(),'Migration is not an ordinary file.');
  const body=readFileSync(file);
  const hash=createHash('sha1').update('blob '+body.length+'\0').update(body).digest('hex');
  check(hash===BLOB_HASHES[i],'Migration contents changed; stop for schema review.');
 }
 return names;
}
export async function initializeProduction({dbId,confirmation,unbound,files,client,log=console.log}){
 check(confirmation===CONFIRMATION&&unbound===true,'Explicit schema-only authorization and fresh unbound attestation required.');
 check(typeof dbId==='string'&&uuid.test(dbId),'Verified target UUID is required.');
 check(same(files,MIGRATIONS),'Exact 32 reviewed migration names required.');
 async function identity(){
  const dbs=await client.list();
  check(Array.isArray(dbs),'Database inventory unavailable.');
  const matches=dbs.filter(db=>db?.name===TARGET);
  check(matches.length===1&&matches[0].uuid===dbId&&dbs.filter(db=>db?.uuid===dbId).length===1,'Target identity mismatch.');
 }
 async function fresh(){
  await identity();
  const objects=await client.query(QUERIES.objects);
  check(Array.isArray(objects)&&objects.length===0,'Target is not fresh; stop without changes.');
  const fk=await client.query(QUERIES.foreignKeys);
  check(Array.isArray(fk)&&fk.length===0,'Initial foreign key check failed.');
 }
 await fresh();
 const recovery=await client.bookmark();
 check(recovery===true,'Pre-migration recovery point unavailable; no apply.');
 await fresh();
 await client.apply();
 await identity();
 const history=await client.query(QUERIES.history);
 check(Array.isArray(history)&&same(history.map(r=>r.name),MIGRATIONS),'Unexpected migration history; stop.');
 const tables=await client.query(QUERIES.tables);
 check(Array.isArray(tables)&&same(tables.map(r=>r.name),[...TABLES,'d1_migrations'].sort()),'Unexpected table inventory; stop.');
 const fk=await client.query(QUERIES.foreignKeys);
 check(Array.isArray(fk)&&fk.length===0,'Post-migration foreign key check failed.');
 const counts=await client.query(QUERIES.counts);
 check(Array.isArray(counts)&&counts.length===1&&same(Object.keys(counts[0]).sort(),[...TABLES].sort())&&TABLES.every(t=>counts[0][t]===0),'Nonempty or unverifiable application tables; stop.');
 log('PASS: 32 reviewed migrations, 48 empty application tables, ordered migration history, foreign keys, and pre-migration bookmark verified.');
}
async function main(){
 const {PRODUCTION_D1_ID:dbId,PRODUCTION_CF_ACCOUNT_ID:accountId,PRODUCTION_CF_D1_TOKEN:token,PRODUCTION_D1_CONFIRMATION:confirmation,PRODUCTION_D1_UNBOUND:unbound,WRANGLER_BIN:wrangler}=process.env;
 check(uuid.test(dbId||'')&&/^[0-9a-f]{32}$/i.test(accountId||'')&&typeof token==='string'&&token.length>=20,'Protected target/account/temporary token required.');
 check(confirmation===CONFIRMATION&&unbound==='true','Explicit schema-only authorization and unbound attestation required.');
 check(typeof wrangler==='string'&&isAbsolute(wrangler),'Pinned Wrangler required.');
 const source=fileURLToPath(new URL('../database/',import.meta.url));
 const files=validateMigrationDirectory(source);
 const dir=mkdtempSync(join(tmpdir(),'bc-production-init-'));
 try{
  chmodSync(dir,0o700);mkdirSync(join(dir,'database'),{mode:0o700});
  for(const name of files){const dest=join(dir,'database',name);copyFileSync(join(source,name),dest);chmodSync(dest,0o600);}
  validateMigrationDirectory(join(dir,'database'));
  const config=join(dir,'wrangler.json');
  writeFileSync(config,JSON.stringify({name:'bc-production-schema-init',account_id:accountId,compatibility_date:'2025-11-01',d1_databases:[{binding:'PRODUCTION_DB',database_name:TARGET,database_id:dbId,migrations_dir:'database'}]}),{mode:0o600});
  const env={PATH:process.env.PATH||'/usr/bin:/bin',HOME:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,TMPDIR:dir,CI:'true',CLOUDFLARE_SEND_METRICS:'false',CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token};
  function cli(args){
   try{return execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,maxBuffer:4*1024*1024});}
   catch{throw Error('D1 command failed; stop and inspect privately. Never retry apply automatically.');}
  }
  const client={
   list:()=>JSON.parse(cli(['list','--json'])),
   async bookmark(){
    // Official Cloudflare D1 read-only bookmark endpoint. Never print the bookmark.
    const timestamp=new Date().toISOString();
    try{
     const url=new URL('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+dbId+'/time_travel/bookmark');
     url.searchParams.set('timestamp',timestamp);
     const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
     if(!res.ok)return false;
     const value=await res.json();
     return value?.success===true&&typeof value?.result?.bookmark==='string'&&value.result.bookmark.length>20;
    }catch{return false;}
   },
   query(sql){
    check(Object.values(QUERIES).includes(sql),'Unexpected SQL; stop.');
    const r=JSON.parse(cli(['execute','PRODUCTION_DB','--remote','--command',sql,'--json']));
    check(Array.isArray(r)&&r.length===1&&r[0].success===true&&Array.isArray(r[0].results),'D1 read query failed.');
    return r[0].results;
   },
   apply(){cli(['migrations','apply','PRODUCTION_DB','--remote']);}
  };
  await initializeProduction({dbId,confirmation,unbound:unbound==='true',files,client});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(error=>{console.error(error instanceof SyntaxError?'Unexpected provider response; stop.':error.message);process.exitCode=1;});
