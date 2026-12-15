import {readSessionToken,revokeSession,clearSessionCookie} from '../../server-preparation/sessions.js';
function reply(body,status=200,clear=false){
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(clear)headers['Set-Cookie']=clearSessionCookie;
 return Response.json(body,{status,headers});
}
export async function onRequestPost({request,env}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Origin denied.'},403);
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({error:'Session service unavailable.'},503);
 const token=readSessionToken(request);
 try{
  if(token)await revokeSession(env.DB,token,Math.floor(Date.now()/1000));
  return reply({authenticated:false},200,true);
 }catch{return reply({error:'Logout could not be completed. Retry.'},503);}
}
