// Draft Cloudflare Cron entrypoint factory. Deploy each role on a different
// Worker; no customer DB, Stripe key, other role token, or HTTP capability.
import {invokeKyMonitor} from './ky-monitor-scheduled-client.js';
const cronByRole=Object.freeze({scan:'5 * * * *',watch:'20,50 * * * *'});
const reject=()=>{throw Error('Monitoring clock unavailable; independent review required.');};
export function createKyMonitorClock(role,{now=Date.now,fetcher=fetch,beforeWatch}={}){
 if(!Object.hasOwn(cronByRole,role))return reject();
 return {
  fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});},
  async scheduled(event,env){
   const t=now(),due=event?.scheduledTime;
   if(env?.KY_CLOCK_ENABLED!=='true'||env?.KY_CLOCK_ROLE!==role||event?.cron!==cronByRole[role]||
    !Number.isSafeInteger(due)||due<0||due%60000!==0||!Number.isSafeInteger(t)||t<due)return reject();
   const minute=Math.floor(due/60000)%60;
   if(role==='scan'?minute!==5||t-due>=600000:![20,50].includes(minute)||t-due>=300000)return reject();
   if(!/^[a-f0-9]{64}$/.test(env.KY_CLOCK_TOKEN??''))return reject();
   if(role==='watch'&&beforeWatch){
    const proof=await beforeWatch({env,now:Math.floor(t/1000),fetcher,clock:()=>Math.floor(now()/1000)});
    const after=now();
    if(proof?.continueWatch!==true||!Number.isSafeInteger(after)||after<t||after-due>=300000)return reject();
   }
   // Never use the scheduled timestamp as a caller-supplied journal slot.
   // The application checks its own current clock and immutable claim.
   return invokeKyMonitor({action:role,token:env.KY_CLOCK_TOKEN,fetcher});
  }
 };
}
