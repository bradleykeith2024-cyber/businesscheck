// Internal helpers for a managed OIDC authorization-code flow.
function randomHex(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');}
export async function beginAuthorization({authorizationEndpoint,clientId,redirectUri}){
 const url=new URL(authorizationEndpoint),callback=new URL(redirectUri);
 if(url.protocol!=='https:'||callback.protocol!=='https:'||url.username||url.password||url.hash||callback.username||callback.password||callback.hash||typeof clientId!=='string'||!clientId)throw Error('Invalid OIDC configuration');
 const state=randomHex(),nonce=randomHex(),verifier=randomHex();
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
 const challenge=btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
 for(const [key,value] of Object.entries({response_type:'code',client_id:clientId,redirect_uri:callback.href,scope:'openid email',state,nonce,code_challenge:challenge,code_challenge_method:'S256'}))url.searchParams.set(key,value);
 // Explicit Google account selection prevents silently reusing the previous identity.
 if(url.origin==='https://accounts.google.com'&&url.pathname==='/o/oauth2/v2/auth'){
  url.searchParams.delete('login_hint');
  url.searchParams.set('prompt','select_account');
 }
 return {url:url.href,state,nonce,verifier};
}
export async function hashAuthorizationState(state){
 if(typeof state!=='string'||!/^[a-f0-9]{64}$/.test(state))throw Error('Invalid state');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(state))),b=>b.toString(16).padStart(2,'0')).join('');
}
