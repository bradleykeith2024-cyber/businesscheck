import {consumeLoginState} from './oidc-state.js';
import {completeVerifiedLogin} from './verified-login.js';

// exchangeVerifiedIdentity must be a maintained OIDC client performing code exchange,
// PKCE, signature, issuer, audience, expiry and nonce validation. No raw JWT decoding.
export async function finishAuthorization({db,request,now,exchangeVerifiedIdentity}){
 const url=new URL(request.url);
 const states=url.searchParams.getAll('state'),codes=url.searchParams.getAll('code');
 const cookies=(request.headers.get('Cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith('__Host-bc_login='));
 if(url.searchParams.has('error')||states.length!==1||codes.length!==1||cookies.length!==1||!codes[0]||codes[0].length>4096)return null;
 const browserToken=cookies[0].slice('__Host-bc_login='.length);
 if(!/^[a-f0-9]{64}$/.test(states[0])||!/^[a-f0-9]{64}$/.test(browserToken))return null;
 const transaction=await consumeLoginState(db,states[0],browserToken,now);
 if(!transaction)return null;
 const identity=await exchangeVerifiedIdentity({code:codes[0],verifier:transaction.verifier,nonce:transaction.nonce,state:states[0],callbackUrl:request.url});
 return completeVerifiedLogin(db,identity,now);
}
