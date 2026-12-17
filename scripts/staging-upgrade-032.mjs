// Dedicated migration 032 upgrade for the already-initialized, empty staging database.
// Never run against production. This is not the original fresh-database initializer.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
export const STAGING_NAME='businesscheck-staging';
export const CONFIRMATION='UPGRADE businesscheck-staging TO 032';
export const MIGRATIONS=Object.freeze(["001_workspace.sql","002_commercial.sql","003_payment_ledger.sql","004_admin_review.sql","005_identity.sql","006_usage_guard.sql","007_atomic_guard.sql","008_sessions_rate.sql","009_oidc_state.sql","010_team_invitations.sql","011_scheduled_jobs.sql","012_signature_requests.sql","013_website_leads.sql","014_online_booking.sql","015_booking_contact_log.sql","016_booking_email_delivery.sql","017_lead_email_followups.sql","018_checkout_attempts.sql","019_initial_subscription_activation.sql","020_subscription_renewals.sql","021_subscription_notices.sql","022_satisfaction_refunds.sql","023_restriction_sessions.sql","024_fraud_reviews.sql","025_voluntary_tips.sql","026_payment_environment.sql","027_normal_cancellation_release.sql","028_customer_refund_requests.sql","029_payment_disputes.sql","030_checkout_expiry_recoveries.sql","031_pilot_feedback.sql","032_workspace_deletion_requests.sql"]);
export const EXISTING_TABLES=Object.freeze(["account_identities","account_restrictions","account_sessions","accounts","admin_audit","billing_accounts","billing_events","booking_contact_log","booking_email_attempts","booking_email_settings","booking_requests","booking_settings","booking_slots","checkout_attempts","checkout_expiry_recoveries","customer_refund_requests","fraud_review_decisions","fraud_reviews","guarded_requests","initial_subscription_activations","lead_email_attempts","lead_email_permissions","lead_email_settings","memberships","oidc_login_state","payment_dispute_observations","payment_ledger","payment_sandbox_environment","pilot_feedback","platform_usage","refund_reviews","request_windows","satisfaction_refund_approvals","satisfaction_refund_completions","scheduled_jobs","signature_requests","subscription_notices","subscription_renewals","team_invitations","tip_attempts","tip_completions","usage_periods","usage_reservations","website_lead_pages","website_leads","workspace_documents","workspaces"]);
const NEW_TABLE='workspace_deletion_requests';
const NEW_INDEXES=['workspace_deletion_history','workspace_deletion_one_pending'];
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check=(condition,message)=>{if(!condition)throw new Error(message);};
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
async function verify(client,upgraded){
 const history=await client.query('SELECT name FROM d1_migrations ORDER BY id');
 check(same(history?.map(r=>r.name),MIGRATIONS.slice(0,upgraded?32:31)),'Unexpected migration history; stop without applying.');
 const names=await client.query("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN ('_cf_KV','sqlite_sequence','d1_migrations') ORDER BY name");
 const expected=[...EXISTING_TABLES,...(upgraded?[NEW_TABLE]:[])].sort();
 check(same(names?.map(r=>r.name),expected),'Unexpected schema; stop without applying.');
 // All names are fixed reviewed constants, not untrusted remote names.
 const counts=[];
 // D1 limits compound SELECT terms; check every table in bounded batches.
 for(let i=0;i<expected.length;i+=8){
  const batch=expected.slice(i,i+8);
  const rows=await client.query(batch.map(name=>"SELECT '"+name+"' AS name, COUNT(*) AS total FROM "+name).join(' UNION ALL ')+' ORDER BY name');
  check(Array.isArray(rows)&&same(rows.map(r=>r.name),batch),'Unexpected table count response.');
  counts.push(...rows);
 }
 check(same(counts?.map(r=>r.name),expected)&&counts.every(r=>r.total===0),'Staging is no longer empty; stop and arrange a separate review.');
 const foreignKeys=await client.query('PRAGMA foreign_key_check');
 check(Array.isArray(foreignKeys)&&foreignKeys.length===0,'Foreign key integrity check failed.');
 if(upgraded){
  const indexes=await client.query("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='workspace_deletion_requests' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  check(same(indexes?.map(r=>r.name),NEW_INDEXES),'New migration index check failed.');
 }
}
export async function upgradeStaging({mode,confirmation,dbId,files,client,log=console.log,now=()=>Date.now()}){
 check(mode==='plan'||mode==='apply','Invalid staging operation.');
 check(mode!=='apply'||confirmation===CONFIRMATION,'Explicit migration 032 confirmation is required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Verified staging UUID is required.');
 check(same(files,MIGRATIONS),'Only the exact 32 reviewed migrations are supported. Stop for schema review.');
 const databases=await client.list();
 check(Array.isArray(databases),'Could not verify database identity.');
 const matches=databases.filter(db=>db?.name===STAGING_NAME);
 check(matches.length===1&&matches[0].uuid===dbId,'Staging database name and UUID do not match.');
 await verify(client,false);
 // A public CI log may record an UTC timestamp, not the recovery bookmark or token.
 // Resolve a specific pre-upgrade timestamp so the protected operator can retrieve
 // the same point later using Cloudflare within its history retention window.
 const timestamp=new Date(now()-5000).toISOString();
 const bookmark=await client.bookmark(timestamp);
 check(typeof bookmark==='string'&&/^[a-f0-9-]{16,256}$/i.test(bookmark),'Recovery bookmark unavailable; stop without applying.');
 log('Verified staging identity, exact 31-migration history, empty application tables and recovery point at '+timestamp+'.');
 if(mode==='plan'){log('Read-only preflight passed: migration 032 is the only pending change.');return;}
 // Recheck state after retrieving the recovery bookmark, just before applying.
 await verify(client,false);
 await client.apply();
 await verify(client,true);
 log('PASS: staging migration 032 applied once; ordered history, new table/indexes, empty records and foreign keys verified.');
}
async function main(){
 const {STAGING_ACTION:mode,STAGING_CONFIRMATION:confirmation,STAGING_D1_ID:dbId,CLOUDFLARE_ACCOUNT_ID:accountId,CLOUDFLARE_API_TOKEN:token,WRANGLER_BIN:wrangler}=process.env;
 check(typeof accountId==='string'&&/^[0-9a-f]{32}$/i.test(accountId),'Protected account ID is required.');
 check(typeof token==='string'&&token.length>0,'Protected short-lived D1 token is required.');
 check(typeof dbId==='string'&&uuidPattern.test(dbId),'Protected verified staging UUID is required.');
 check(typeof wrangler==='string'&&isAbsolute(wrangler),'Pinned Wrangler executable is required.');
 const source=fileURLToPath(new URL('../database/',import.meta.url)),files=readdirSync(source).filter(n=>/^\d{3}_.+\.sql$/.test(n)).sort();
 const dir=mkdtempSync(join(tmpdir(),'bc-staging-upgrade-032-')),config=join(dir,'wrangler.json');
 try{
  mkdirSync(join(dir,'database'));
  for(const file of files)copyFileSync(join(source,file),join(dir,'database',file));
  writeFileSync(config,JSON.stringify({name:'businesscheck-staging-upgrade-032',account_id:accountId,compatibility_date:'2025-11-01',
   d1_databases:[{binding:'STAGING_DB',database_name:STAGING_NAME,database_id:dbId,migrations_dir:'database'}]}),{mode:0o600});
  function cli(args){
   try{return execFileSync(wrangler,['d1',...args,'--config',config],{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,
    env:{...process.env,CLOUDFLARE_SEND_METRICS:'false',CI:'true'}});}
   catch{throw Error('Cloudflare D1 command failed. Stop and review privately; do not rerun apply automatically.');}
  }
  const client={
   list:()=>JSON.parse(cli(['list','--json'])),
   query(sql){
    const result=JSON.parse(cli(['execute','STAGING_DB','--remote','--command',sql,'--json']));
    check(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 verification query failed.');
    return result[0].results;
   },
   async bookmark(timestamp){
    // This read-only official API call is bound to the verified account and database IDs.
    const url=new URL('https://api.cloudflare.com/client/v4/accounts/'+accountId+'/d1/database/'+dbId+'/time_travel/bookmark');
    url.searchParams.set('timestamp',timestamp);
    try{
     const response=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});
     if(!response.ok)throw Error('Provider error');
     const data=await response.json();
     if(data.success!==true)throw Error('Provider error');
     return data.result?.bookmark;
    }catch{throw Error('Could not verify Cloudflare recovery point. No migration may proceed.');}
   },
   apply(){cli(['migrations','apply','STAGING_DB','--remote']);}
  };
  await upgradeStaging({mode,confirmation,dbId,files,client});
 }finally{rmSync(dir,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(error=>{console.error(error instanceof SyntaxError?'Unexpected provider response; stop and review.':error.message);process.exitCode=1;});
}
