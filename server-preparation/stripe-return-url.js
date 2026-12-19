// Allow exactly the reviewed isolated staging project. Adding another test
// hostname requires a reviewed code change, not merely an environment flag.
export const isSandboxOrigin=origin=>origin==='https://businesscheck-staging.pages.dev';
// Return only to that canonical staging project.
export function sandboxReturnUrl(origin){
 if(!isSandboxOrigin(origin))throw Error('Invalid sandbox return origin');
 return origin+'/payment-sandbox.html';
}

// Stripe Checkout currently returns both hosted /c/pay/ and /g/pay/ routes.
// Keep the provider origin and exact returned test session identity mandatory.
export function verifiedHostedCheckoutUrl(value,sessionId){
 if(typeof value!=='string'||typeof sessionId!=='string'||!/^cs_test_[A-Za-z0-9_]{1,192}$/.test(sessionId))throw Error('Unexpected checkout URL');
 const url=new URL(value);
 if(url.origin!=='https://checkout.stripe.com'||url.username||url.password||!['/c/pay/'+sessionId,'/g/pay/'+sessionId].includes(url.pathname))throw Error('Unexpected checkout URL');
 return value;
}
