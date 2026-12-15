import {hashAuthorizationState} from './oidc-flow.js';
export async function storeLoginState(db,flow,browserToken,now){
 if(!Number.isSafeInteger(now)||now<0||!['nonce','verifier'].every(k=>typeof flow[k]==='string'&&/^[a-f0-9]{64}$/.test(flow[k])))throw Error('Invalid login transaction');
 const stateHash=await hashAuthorizationState(flow.state),browserHash=await hashAuthorizationState(browserToken);
 const r=await db.prepare("INSERT INTO oidc_login_state(state_hash,browser_hash,nonce,verifier,expires_at) VALUES(?,?,?,?,?)").bind(stateHash,browserHash,flow.nonce,flow.verifier,now+600).run();
 if(r.meta?.changes!==1)throw Error('Login state creation failed');
}
export async function consumeLoginState(db,state,browserToken,now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid time');
 const stateHash=await hashAuthorizationState(state),browserHash=await hashAuthorizationState(browserToken);
 return db.prepare("DELETE FROM oidc_login_state WHERE state_hash=? AND browser_hash=? AND expires_at>? RETURNING nonce,verifier").bind(stateHash,browserHash,now).first();
}
export async function purgeExpiredLoginState(db,now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('Invalid time');
 return db.prepare("DELETE FROM oidc_login_state WHERE expires_at<=?").bind(now).run();
}
