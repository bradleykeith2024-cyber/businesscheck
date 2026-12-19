import {sandboxReturnUrl} from './stripe-return-url.js';
// Sandbox only. Portal configuration is fetched and checked before each session.
// Subscription plan changes and immediate cancellation are not supported.
const valid=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&/^[A-Za-z0-9_-]{1,200}$/.test(v);

export async function createStripeBillingPortal({db,account,workspace,now,secret,configurationId,enabled,origin,fetcher=fetch}){
 if(enabled!==true||!db||typeof secret!=='string'||!/^sk_test_[A-Za-z0-9_]+$/.test(secret)||!valid(configurationId,'bpc_')||!valid(account,'')||!valid(workspace,'')||!Number.isSafeInteger(now))return {allowed:false};
 const returnUrl=sandboxReturnUrl(origin);
 // The session customer is selected exclusively from the owner's server record.
 const billing=await db.prepare("SELECT b.provider_customer_id FROM billing_accounts b JOIN memberships m ON m.workspace_id=b.workspace_id WHERE b.workspace_id=? AND m.account_id=? AND m.role='owner' AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=m.account_id AND r.kind='permanent' AND r.revoked_at IS NULL AND r.starts_at<=?)").bind(workspace,account,now).first();
 if(!valid(billing?.provider_customer_id,'cus_'))return {allowed:false};
 async function request(path,body){
  const r=await fetcher('https://api.stripe.com/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+secret,'Stripe-Version':'2025-08-27.basil',...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},redirect:'manual',signal:AbortSignal.timeout(10000),...(body?{body:body.toString()}:{})});
  if(!r.ok)throw Error('Billing portal unavailable');
  const data=await r.json();
  if(data.livemode!==false)throw Error('Unexpected billing mode');
  return data;
 }
 const config=await request('billing_portal/configurations/'+configurationId);
 const features=config.features;
 if(config.id!==configurationId||config.object!=='billing_portal.configuration'||config.active!==true||features?.subscription_update?.enabled!==false||features?.subscription_cancel?.enabled!==true||features.subscription_cancel.mode!=='at_period_end'||features.subscription_cancel.proration_behavior!=='none'||features?.invoice_history?.enabled!==true||features?.payment_method_update?.enabled!==true)throw Error('Unsafe billing portal configuration');
 const session=await request('billing_portal/sessions',new URLSearchParams({customer:billing.provider_customer_id,configuration:configurationId,return_url:returnUrl}));
 if(session.object!=='billing_portal.session'||session.customer!==billing.provider_customer_id||session.configuration!==configurationId||!valid(session.id,'bps_')||typeof session.url!=='string'||session.return_url!==returnUrl)throw Error('Unexpected billing portal session');
 const url=new URL(session.url);
 // Stripe may return the legacy path token or the newer query token. Never log either token.
 const legacy=/^\/p\/session\/[A-Za-z0-9_-]{1,512}$/.test(url.pathname)&&!url.search;
 const current=url.pathname==='/p/session'&&/^\?secret=[A-Za-z0-9_-]{1,512}$/.test(url.search);
 if(url.origin!=='https://billing.stripe.com'||url.username||url.password||url.hash||!(legacy||current))throw Error('Unexpected billing portal URL');
 return {allowed:true,url:session.url};
}
