import {completeTaxSandboxRefund} from '../../server-preparation/stripe-tax-sandbox-completion.js';
const reply=(body,status)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
async function smallJson(request){
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||!request.body)throw Error();
 const r=request.body.getReader(),d=new TextDecoder('utf-8',{fatal:true});
 let size=0,s='';
 try{while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>512){await r.cancel();throw Error();}s+=d.decode(value,{stream:true});}return JSON.parse(s+d.decode());}finally{r.releaseLock();}
}
export async function onRequestPost({request,env}){
 // No parsing or body echo on disabled environment; no browser receipt input.
 if(env.PAYMENT_SANDBOX_TAX_COMPLETION_ENABLED!=='true')return reply({error:'Tax refund completion unavailable.'},503);
 let b;try{b=await smallJson(request);}catch{return reply({error:'Invalid request.'},400);}
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==1||!Object.hasOwn(b,'reviewId'))return reply({error:'Invalid request.'},400);
 const r=await completeTaxSandboxRefund({request,env,reviewId:b.reviewId});
 if(r.completed)return reply({testMode:true,completed:true,alreadyCompleted:r.alreadyCompleted,refundSent:false},200);
 return reply({error:r.status===401?'Unauthorized.':r.status===403?'Forbidden.':r.status===400?'Invalid request.':'Tax refund completion requires review.'},r.status);
}
