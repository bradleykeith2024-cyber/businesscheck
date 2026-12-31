// Scheduled monitoring is restricted to exact, read-only Stripe resources.
// Latch any transport/budget violation for the entire scan, even when a
// downstream reader catches the error. This does not verify key permissions.
const allowed=/^https:\/\/api\.stripe\.com\/v1\/(?:account|checkout\/sessions\/cs_live_[A-Za-z0-9_]{1,192}|subscriptions\/sub_[A-Za-z0-9_]{1,196})$/;
export function createKyScheduledStripeRead(fetcher=fetch){
 let reads=0,failed=false;
 const reject=()=>{failed=true;throw Error('Scheduled Stripe coverage unavailable');};
 const read=async(url,options)=>{
  if(failed||reads>=20||typeof url!=='string'||url.trim()!==url||!allowed.test(url)||options?.method!=='GET'||options.redirect!=='manual'||options.body!=null)return reject();
  ++reads;
  try{
   const response=await fetcher(url,options);
   if(response?.ok!==true||response.redirected===true)return reject();
   return response;
  }catch{return reject();}
 };
 return {read,failed:()=>failed};
}
