import {verifiedPublicAdmission} from '../../server-preparation/public-registration.js';
import {verifiedPilotAdmission} from '../../server-preparation/pilot-admission.js';
import {finishAuthorization} from '../../server-preparation/oidc-callback.js';
import {exchangeIdentity} from '../../server-preparation/oidc-client.js';
const clear='__Host-bc_login=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
export async function onRequestGet({request,env}){
 const headers=new Headers({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Set-Cookie':clear});
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.OIDC_LOGIN_ENABLED!=='true'||!env.DB)return new Response('Customer login unavailable',{status:503,headers});
 try{
 const url=new URL(request.url);
 if(url.origin+url.pathname!==env.OIDC_REDIRECT_URI)return new Response('Invalid callback',{status:400,headers});
 const result=await finishAuthorization({db:env.DB,request,now:Math.floor(Date.now()/1000),exchangeVerifiedIdentity:async args=>{const identity=await exchangeIdentity(env,args);if(!await verifiedPilotAdmission(identity,env,request)&&!await verifiedPublicAdmission(identity,env,request,Math.floor(Date.now()/1000)))throw Error('Account admission denied');return identity;}});
 if(!result?.allowed)return new Response('Login denied',{status:403,headers});
 headers.append('Set-Cookie',result.cookie);
 headers.set('Location','/account.html');
 return new Response(null,{status:303,headers});
 }catch{return new Response('Login failed. Please start again.',{status:400,headers});}
}
