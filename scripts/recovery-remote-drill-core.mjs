// Offline-testable recovery orchestration. No credential handling or remote CLI here.
// A future operator-reviewed adapter must implement the explicit source/target methods.
import {preflight, SOURCE, TARGET} from './recovery-remote-preflight.mjs';

const verify=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const schemaSql="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE substr(name,1,7) <> 'sqlite_' AND substr(name,1,4) <> '_cf_' ORDER BY type,name";
const emptySql="SELECT type,name FROM sqlite_schema WHERE name NOT IN ('_cf_KV','sqlite_sequence') ORDER BY type,name";
const foreignSql='PRAGMA foreign_key_check';
const ordered=row=>Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)));
const sortRows=rows=>rows.map(ordered).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));

async function read(client,name,id,sql){
 const result=await client.query(name,id,sql);
 verify(Array.isArray(result),'Expected a verified database query result.');
 return result;
}
async function identity(client,sourceId,targetId){
 const inventory=await client.list();
 verify(Array.isArray(inventory),'Database inventory unavailable; stop.');
 for(const [name,id] of [[SOURCE,sourceId],[TARGET,targetId]]){
  const matching=inventory.filter(db=>db?.name===name);
  verify(matching.length===1&&matching[0].uuid===id&&inventory.filter(db=>db?.uuid===id).length===1,'Database identity changed; stop.');
 }
}
async function blank(client,name,id){
 verify((await read(client,name,id,emptySql)).length===0,'Recovery destination is not empty; stop without import.');
 verify((await read(client,name,id,foreignSql)).length===0,'Foreign-key check failed; stop.');
}
async function snapshot(client,name,id){
 const objects=sortRows(await read(client,name,id,schemaSql));
 verify(objects.length>0,'Expected full application schema.');
 const data={};
 for(const row of objects){
  verify(typeof row.name==='string'&&/^[a-z_][a-z0-9_]*$/i.test(row.name),'Unexpected schema object name; stop.');
  if(row.type==='table')data[row.name]=sortRows(await read(client,name,id,`SELECT * FROM "${row.name}"`));
 }
 verify((await read(client,name,id,foreignSql)).length===0,'Foreign-key check failed; stop.');
 return {objects,data};
}
// Migration 023 revokes the blocked account when the fixture confirms fraud.
export function checkFixtureSessions(sessions,loginStates){
 verify(Array.isArray(sessions)&&sessions.length===3,'Expected three fictional sessions.');
 const byAccount=new Map(sessions.map(row=>[row.account_id,row.revoked_at]));
 verify(byAccount.get('a')===null&&byAccount.get('b')===null,'Expected both unrestricted fictional sessions.');
 const revoked=byAccount.get('blocked');
 verify(Number.isSafeInteger(revoked)&&revoked>0,'Expected the blocked fictional session to be revoked.');
 verify(Array.isArray(loginStates)&&loginStates.length===1,'Expected one fictional login state.');
}
function checkFixture(snap,migrations){
 const d=snap.data;
 verify(same((d.d1_migrations||[]).slice().sort((a,b)=>a.id-b.id).map(r=>r.name),migrations),'Full migration history mismatch; stop.');
 verify(same((d.accounts||[]).map(r=>r.email).sort(),['alice@example.test','blocked@example.test','bob@example.test']),'Unexpected fictional account fixture; stop.');
 verify(d.workspaces?.length===2&&d.workspace_documents?.length===2&&d.pilot_feedback?.length===2&&d.workspace_deletion_requests?.length===2&&d.payment_ledger?.length===1,'Missing expected fictional application records.');
 verify(same((d.account_restrictions||[]).map(r=>[r.account_id,r.kind,r.reason,r.revoked_at]),[['blocked','permanent','confirmed_fraud',null]]),'Confirmed restriction did not survive or a dismissed allegation restricted an account.');
 verify(same((d.admin_audit||[]).map(r=>[r.target_id,r.reason_code]).sort(),[['fictional-confirmed','confirmed'],['fictional-dismissed','dismissed']]),'Fictional review audit mismatch.');
 checkFixtureSessions(d.account_sessions,d.oidc_login_state);
}
function checkSanitized(before,after){
 verify(same(before.objects,after.objects),'Unexpected schema change during session invalidation.');
 const keys=Object.keys(before.data);
 verify(same(keys,Object.keys(after.data)),'Unexpected restored table change.');
 for(const key of keys){
  if(key==='oidc_login_state')verify(after.data[key].length===0,'Login state not cleared.');
  else if(key==='account_sessions'){
   const blockedRevocation=rows=>rows.find(r=>r.account_id==='blocked')?.revoked_at;
   verify(blockedRevocation(before.data[key])===blockedRevocation(after.data[key]),'Existing session revocation changed.');
   const withoutRevoked=rows=>sortRows(rows.map(({revoked_at,...r})=>r));
   verify(after.data[key].every(r=>Number.isSafeInteger(r.revoked_at)&&r.revoked_at>0)&&same(withoutRevoked(before.data[key]),withoutRevoked(after.data[key])),'Session invalidation incomplete or changed unrelated fields.');
  }else verify(same(before.data[key],after.data[key]),'Unexpected restored data change during session invalidation.');
 }
}

// Do not call this against any remote adapter without a fresh owner decision and
// independent verification of both fixture-only databases' deployment isolation.
// Each mutating adapter method must re-check its explicit fixed database identity,
// fail closed, and NEVER accept caller-supplied SQL, file paths, or arbitrary names.
export async function runRecoveryDrill({client,sourceId,targetId,migrations,confirmedIsolatedWrite=false}){
 verify(confirmedIsolatedWrite===true,'Separate owner approval and current binding review required.');
 verify(Array.isArray(migrations)&&migrations.length>0&&migrations.every((m,i)=>typeof m==='string'&&/^\d{3}_[a-z0-9_]+\.sql$/i.test(m)&&(i===0||m>migrations[i-1])),'Explicit ordered migration filenames required.');
 await preflight({sourceId,targetId,client});
 await identity(client,sourceId,targetId);
 await client.migrateSource(SOURCE,sourceId);
 await identity(client,sourceId,targetId);
 await client.seedSource(SOURCE,sourceId);
 await identity(client,sourceId,targetId);
 const expected=await snapshot(client,SOURCE,sourceId);
 checkFixture(expected,migrations);
 await blank(client,TARGET,targetId);
 await client.exportSource(SOURCE,sourceId);
 await identity(client,sourceId,targetId);
 await blank(client,TARGET,targetId);
 await client.importTarget(TARGET,targetId);
 await identity(client,sourceId,targetId);
 const restored=await snapshot(client,TARGET,targetId);
 verify(same(expected,restored),'Restored schema or row contents differ from source; stop.');
 checkFixture(restored,migrations);
 await client.sanitizeTarget(TARGET,targetId);
 await identity(client,sourceId,targetId);
 checkSanitized(restored,await snapshot(client,TARGET,targetId));
 verify(same(expected,await snapshot(client,SOURCE,sourceId)),'Source changed after backup; stop.');
 return {verified:true,tables:Object.keys(expected.data).length,schemaObjects:expected.objects.length,migrations:migrations.length};
}
