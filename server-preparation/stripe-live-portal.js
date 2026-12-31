import {PUBLIC_ORIGIN} from './public-registration.js';
import {liveBillingAccess,liveOwnedCustomer} from './live-billing-access.js';

export function livePortalConfigured(env){
 return env.LIVE_PORTAL_ENABLED==='true'&&/^rk_live_[A-Za-z0-9_]{16,}$/.test(env.STRIPE_LIVE_RESTRICTED_KEY??'')&&/^acct_[A-Za-z0-9_]{1,64}$/.test(env.STRIPE_LIVE_ACCOUNT_ID??'')&&/^bpc_[A-Za-z0-9_]{1,196}$/.test(env.STRIPE_LIVE_PORTAL_CONFIGURATION??'');
}
export function verifiedLivePortalUrl(value){
 if(typeof value!=='string')throw Error('Invalid portal URL');
 const u=new URL(value);
 const legacy=/^\/p\/session\/[A-Za-z0-9_-]{1,512}$/.test(u.pathname)&&!u.search;
 const current=u.pathname==='/p/session'&&/^\?secret=[A-Za-z0-9_-]{1,512}$/.test(u.search);
 if(u.origin!=='https://billing.stripe.com'||u.username||u.password||u.hash||!(legacy||current))throw Error('Invalid portal URL');
 return value;
}

export async function createLiveBillingPortal({env,request,account,workspace,now,fetcher=fetch}){
 if(!livePortalConfigured(env))return {allowed:false};
 const db=await liveBillingAccess(env,request,'LIVE_PORTAL_ENABLED');
 if(!db)return {allowed:false};
 const customer=await liveOwnedCustomer(db,{account,workspace,now});
 if(!customer)return {allowed:false};
 const configuration=env.STRIPE_LIVE_PORTAL_CONFIGURATION,returnUrl=PUBLIC_ORIGIN+'/account.html';
 async function call(path,body){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.STRIPE_LIVE_RESTRICTED_KEY,'Stripe-Version':'2026-12-16.endive',...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},redirect:'manual',signal:AbortSignal.timeout(10000),...(body?{body:body.toString()}:{})});
  if(!r.ok)throw Error('Portal unavailable');
  return r.json();
 }
 const a=await call('account');
 if(a.object!=='account'||a.id!==env.STRIPE_LIVE_ACCOUNT_ID)throw Error('Unexpected account');
 const c=await call('customers/'+customer);
 if(c.object!=='customer'||c.id!==customer||c.livemode!==true||c.deleted===true)throw Error('Unexpected customer');
 const cfg=await call('billing_portal/configurations/'+configuration),f=cfg.features;
 if(cfg.object!=='billing_portal.configuration'||cfg.id!==configuration||cfg.livemode!==true||cfg.active!==true||cfg.login_page?.enabled!==false||f?.customer_update?.enabled!==false||!Array.isArray(f.customer_update.allowed_updates)||f.customer_update.allowed_updates.length!==0||f?.subscription_update?.enabled!==false||f?.subscription_cancel?.enabled!==true||f.subscription_cancel.mode!=='at_period_end'||f.subscription_cancel.proration_behavior!=='none'||f.subscription_cancel.cancellation_reason?.enabled!==false||f?.invoice_history?.enabled!==true||f?.payment_method_update?.enabled!==true)throw Error('Unsafe portal configuration');
 const session=await call('billing_portal/sessions',new URLSearchParams({customer,configuration,return_url:returnUrl}));
 if(session.object!=='billing_portal.session'||session.livemode!==true||session.customer!==customer||session.configuration!==configuration||!/^bps_[A-Za-z0-9_]{1,196}$/.test(session.id??'')||session.return_url!==returnUrl)throw Error('Unexpected portal response');
 return {allowed:true,url:verifiedLivePortalUrl(session.url)};
}
