import {publicLoginRate} from '../../server-preparation/public-registration.js';
import {beginAuthorization} from '../../server-preparation/oidc-flow.js';
import {storeLoginState,purgeExpiredLoginState} from '../../server-preparation/oidc-state.js';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.OIDC_LOGIN_ENABLED!=='true'||!env.DB)return new Response('Customer login unavailable',{status:503,headers});
 try{
 const callback=new URL('/api/auth-callback',request.url);
 if(callback.href!==env.OIDC_REDIRECT_URI)throw Error('Invalid callback');
 const now=Math.floor(Date.now()/1000);
 const limit=await publicLoginRate(env,request,now);
 if(!limit.allowed)return new Response('Too many sign-in attempts. Please try again shortly.',{status:429,headers:{...headers,'Retry-After':String(limit.retryAfter)}});
 const flow=await beginAuthorization({authorizationEndpoint:env.OIDC_AUTHORIZATION_ENDPOINT,clientId:env.OIDC_CLIENT_ID,redirectUri:callback.href});
 const browserToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 await purgeExpiredLoginState(env.DB,now);
 await storeLoginState(env.DB,flow,browserToken,now);
 return new Response(null,{status:302,headers:{...headers,Location:flow.url,'Set-Cookie':'__Host-bc_login='+browserToken+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600'}});
 }catch{return new Response('Customer login unavailable',{status:503,headers});}
}
