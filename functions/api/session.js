import {authenticatedAccount} from '../../server-preparation/sessions.js';

function reply(body,status=200){
 return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export async function onRequestGet({request,env}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return reply({authenticated:false,error:'Customer authentication is not enabled.'},503);
 try{
  const account=await authenticatedAccount(env.DB,request,Math.floor(Date.now()/1000));
  if(!account)return reply({authenticated:false},401);
  return reply({authenticated:true});
 }catch{
  return reply({authenticated:false,error:'Session service unavailable.'},503);
 }
}
