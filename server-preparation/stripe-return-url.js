// Return only to a server-configured, isolated Pages staging project.
export function sandboxReturnUrl(origin){
 if(typeof origin!=='string'||!/^https:\/\/[a-z0-9-]+\.pages\.dev$/.test(origin)||origin==='https://businesscheck.pages.dev')throw Error('Invalid sandbox return origin');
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
