import {confirmedBillingWrite} from './billing-write-confirmation.js';
import {inspectCheckout} from './stripe-checkout-inspection.js';
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
// The caller authenticates a staging administrator. Re-read the provider
// on every recovery; never use the earlier browser inspection as authority.
export async function recoverExpiredCheckout({db,kind,attemptId,actor,secret,now,fetcher=fetch}){
 if(!db||!['subscription','tip'].includes(kind)||!valid(attemptId)||!valid(actor)||!Number.isSafeInteger(now))throw Error('Invalid recovery');
 const table=kind==='subscription'?'checkout_attempts':'tip_attempts';
 const row=await db.prepare("SELECT id,workspace_id,state,provider_session_id,amount_minor,updated_at FROM "+table+" WHERE id=?").bind(attemptId).first();
 if(!row||row.state!=='open')return {recovered:false,reason:'not_open'};
 const result=await inspectCheckout({db,kind,attemptId,secret,now,fetcher});
 if(result?.providerVerified!==true||result.assessment!=='expired_unpaid_observed'||result.localState!=='open'||result.workspace!==row.workspace_id)return {recovered:false,reason:'verification_required'};
 const write=await db.prepare("INSERT INTO checkout_expiry_recoveries(kind,attempt_id,workspace_id,session_id,amount_minor,expected_updated_at,expires_at,recovered_at,actor_id) VALUES(?,?,?,?,?,?,?,?,?) RETURNING kind,attempt_id,session_id,actor_id").bind(kind,attemptId,row.workspace_id,row.provider_session_id,row.amount_minor,row.updated_at,result.expiresAt,now,actor).run();
 if(!confirmedBillingWrite(write,{kind,attempt_id:attemptId,session_id:row.provider_session_id,actor_id:actor}))throw Error('Recovery not recorded');
 return {recovered:true};
}
