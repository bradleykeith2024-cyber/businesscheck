import {isSandboxOrigin} from './stripe-return-url.js';

// All sandbox entry points, including read-only diagnostics, require this
// exact opt-in. Disabling authentication also closes existing sessions at
// these routes, before any database or provider request is made.
export function sandboxRequestOrigin(request,env){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!env.DB)return null;
 const origin=new URL(request.url).origin;
 return isSandboxOrigin(origin)&&origin===env.PAYMENT_SANDBOX_ORIGIN?origin:null;
}
export async function sandboxMarkerVerified(db,origin){
 if(!db||!isSandboxOrigin(origin))return false;
 try{
  const marker=await db.prepare("SELECT origin FROM payment_sandbox_environment WHERE id=1 AND purpose='isolated_test_only'").bind().first();
  return marker?.origin===origin;
 }catch{return false;}
}
const validAccount=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
// The account must already be resolved from a verified, unrevoked session.
// Diagnostics may intentionally remain enabled while checkout is off; admin
// review/recovery operations have their own explicit additional release flag.
export function sandboxAdminAllowed(env,account,{requireAdminEnabled=false}={}){
 if(env.CUSTOMER_AUTH_ENABLED!=='true'||!validAccount(account)||typeof env.PAYMENT_SANDBOX_ADMIN_ACCOUNTS!=='string')return false;
 if(requireAdminEnabled&&env.PAYMENT_SANDBOX_ADMIN_ENABLED!=='true')return false;
 try{
  const ids=JSON.parse(env.PAYMENT_SANDBOX_ADMIN_ACCOUNTS);
  return Array.isArray(ids)&&ids.every(validAccount)&&ids.includes(account);
 }catch{return false;}
}
