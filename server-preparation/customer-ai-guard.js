import {authenticatedAccount} from './sessions.js';
import {customerEntitlement} from './customer-entitlement.js';
import {takeRateSlot} from './rate-limit.js';
import {reserveGuarded} from './guarded-reservation.js';

export async function authorizeCustomerAI({request,env,workspace,withSearch}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||env.CUSTOMER_AI_ENABLED!=='true'||!env.DB)return 503;
 if(request.headers.get('Origin')!==new URL(request.url).origin)return 403;
 if(typeof workspace!=='string'||!workspace||workspace.length>128||typeof withSearch!=='boolean')return 400;
 const now=Math.floor(Date.now()/1000);
 const account=await authenticatedAccount(env.DB,request,now);
 if(!account)return 401;
 const policy=JSON.parse(env.CUSTOMER_AI_POLICY||'null');
 if(!policy||!policy.plans||![policy.aiCostMicros,policy.searchCostMicros,policy.platformCeiling,policy.requestsPerMinute].every(v=>Number.isSafeInteger(v)&&v>0))return 503;
 const limits=await customerEntitlement(env.DB,{account,workspace,plans:policy.plans,now});
 if(!limits.allowed)return 403;
 const slot=await takeRateSlot(env.DB,'ai:'+account,now,60,policy.requestsPerMinute);
 if(!slot.allowed)return 429;
 const cost=policy.aiCostMicros+(withSearch?policy.searchCostMicros:0);
 if(!Number.isSafeInteger(cost))return 503;
 const reserved=await reserveGuarded(env.DB,{workspace,requestId:crypto.randomUUID(),period:new Date(now*1000).toISOString().slice(0,7),withSearch,cost,limits,platformCeiling:policy.platformCeiling});
 return reserved?200:429;
}
