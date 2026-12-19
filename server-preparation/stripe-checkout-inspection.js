// Read-only verification of an existing local checkout reservation.
// A provider response is never permission to grant access or release a hold.
const valid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export async function inspectCheckout({db,kind,attemptId,secret,now,fetcher=fetch}){
 if(!db||!['subscription','tip'].includes(kind)||!valid(attemptId)||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||!Number.isSafeInteger(now))throw Error('Invalid inspection');
 const table=kind==='subscription'?'checkout_attempts':'tip_attempts';
 const a=await db.prepare("SELECT id,workspace_id,state,provider_session_id,amount_minor,created_at,updated_at FROM "+table+" WHERE id=?").bind(attemptId).first();
 if(!a)return null;
 const base={kind,attemptId:a.id,workspace:a.workspace_id,localState:a.state,checkedAt:now,readOnly:true};
 if(!['creating','open','uncertain'].includes(a.state))return {...base,providerVerified:false,assessment:'not_unresolved'};
 if(typeof a.provider_session_id!=='string'||!/^cs_test_[A-Za-z0-9_]{1,190}$/.test(a.provider_session_id))return {...base,providerVerified:false,assessment:'manual_review_missing_session'};
 const r=await fetcher('https://api.stripe.com/v1/checkout/sessions/'+a.provider_session_id,{method:'GET',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil'},redirect:'manual',signal:AbortSignal.timeout(10000)});
 if(!r.ok)return {...base,providerVerified:false,assessment:'provider_unavailable'};
 const s=await r.json();
 const mode=kind==='subscription'?'subscription':'payment',key=kind==='subscription'?'checkout_id':'tip_id';
 if(s?.id!==a.provider_session_id||s.object!=='checkout.session'||s.livemode!==false||s.mode!==mode||s.metadata?.purpose!==kind||s.metadata?.[key]!==a.id||s.metadata?.workspace_id!==a.workspace_id||s.client_reference_id!==a.id||s.currency!=='usd'||s.amount_total!==a.amount_minor||!['open','complete','expired'].includes(s.status)||!['paid','unpaid','no_payment_required'].includes(s.payment_status)||!Number.isSafeInteger(s.expires_at)||s.expires_at<a.created_at)return {...base,providerVerified:false,assessment:'provider_identity_or_amount_mismatch'};
 // Detect local changes during the network read; avoid returning stale advice.
 const latest=await db.prepare("SELECT state,provider_session_id,updated_at FROM "+table+" WHERE id=?").bind(attemptId).first();
 if(!latest||latest.state!==a.state||latest.provider_session_id!==a.provider_session_id||latest.updated_at!==a.updated_at)return {...base,providerVerified:false,assessment:'local_state_changed'};
 let assessment='manual_review_required';
 if(s.status==='expired'&&s.payment_status==='unpaid'&&s.subscription==null&&s.payment_intent==null&&s.expires_at<=now)assessment='expired_unpaid_observed';
 else if(s.status==='complete'&&s.payment_status==='paid')assessment='paid_reconciliation_required';
 else if(s.status==='open'&&s.payment_status==='unpaid')assessment='checkout_still_open';
 return {...base,providerVerified:true,providerStatus:s.status,paymentStatus:s.payment_status,expiresAt:s.expires_at,assessment};
}
