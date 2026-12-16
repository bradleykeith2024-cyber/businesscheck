import {withdrawalConfigured,verifyWithdrawalToken} from '../../server-preparation/lead-email-withdrawal.js';
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"};
const page=(title,body,status=200)=>new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>body{font:16px/1.6 system-ui,sans-serif;background:#f1f6fa;color:#173348}main{max-width:560px;margin:40px auto;padding:24px;background:white;border-radius:12px}button{font:inherit;padding:12px 20px;cursor:pointer}</style></head><body><main><h1>'+title+'</h1>'+body+'</main></body></html>',{status,headers});
const invalid=()=>page('Link unavailable','<p>This link is not valid. Contact the business directly if you need to stop messages.</p>',404);
const unavailable=()=>page('Unable to update preferences','<p>Please try again or contact the business directly.</p>',503);
export async function onRequestGet({env,params}){
 try{
  if(!withdrawalConfigured(env)||!env.DB)return unavailable();
  const id=await verifyWithdrawalToken(env,params.token);
  if(!id)return invalid();
  // GET deliberately does not modify consent: email scanners may follow links.
  return page('Stop automatic quote follow-ups','<p>Confirm below to stop automatic follow-up emails about this quote request. This does not cancel your quote or appointment.</p><form method="post"><button type="submit">Stop automatic emails</button></form>');
 }catch{return unavailable();}
}
export async function onRequestPost({request,env,params}){
 if(request.headers.get('Origin')!==new URL(request.url).origin)return page('Request denied','<p>Open the original link and try again.</p>',403);
 try{
  if(!withdrawalConfigured(env)||!env.DB)return unavailable();
  const id=await verifyWithdrawalToken(env,params.token);
  if(!id)return invalid();
  const now=Math.floor(Date.now()/1000);
  const result=await env.DB.prepare("UPDATE lead_email_permissions SET withdrawn_at=MAX(consent_at,?) WHERE lead_id=? AND withdrawn_at IS NULL").bind(now,id).run();
  if(!result.success)return unavailable();
  // A repeated withdrawal or deleted lead is also safe; never disclose whether a lead exists.
  return page('Automatic follow-ups stopped','<p>No new automatic follow-up should be sent for this request. An email already being processed may still arrive. You can contact the business directly at any time.</p>');
 }catch{return unavailable();}
}
