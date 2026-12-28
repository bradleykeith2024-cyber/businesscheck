import {PUBLIC_ORIGIN} from '../../server-preparation/public-registration.js';
import {liveBillingContext,liveBillingReply as reply,readBillingJson,validBillingId} from '../../server-preparation/live-billing-access.js';
import {createLiveBillingPortal} from '../../server-preparation/stripe-live-portal.js';
import {takeRateSlot} from '../../server-preparation/rate-limit.js';

export async function onRequestPost({request,env}){
 try{
  const c=await liveBillingContext(env,request,'LIVE_PORTAL_ENABLED');if(c.error)return c.error;
  if(request.headers.get('Origin')!==PUBLIC_ORIGIN)return reply({error:'Origin denied.'},403);
  let b;try{b=await readBillingJson(request);}catch{return reply({error:'Invalid request.'},400);}
  if(!validBillingId(b.workspace)||Object.keys(b).some(k=>k!=='workspace'))return reply({error:'Invalid request.'},400);
  const slot=await takeRateSlot(c.db,'live-portal:'+c.account,c.now,300,5);
  if(!slot.allowed)return reply({error:'Try again shortly.'},429);
  const result=await createLiveBillingPortal({env,request,account:c.account,workspace:b.workspace,now:c.now});
  return result.allowed?reply({url:result.url}):reply({error:'Billing portal unavailable.'},404);
 }catch{return reply({error:'Billing portal unavailable.'},503);}
}
