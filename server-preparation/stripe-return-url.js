// Return only to a server-configured, isolated Pages staging project.
export function sandboxReturnUrl(origin){
 if(typeof origin!=='string'||!/^https:\/\/[a-z0-9-]+\.pages\.dev$/.test(origin)||origin==='https://businesscheck.pages.dev')throw Error('Invalid sandbox return origin');
 return origin+'/payment-sandbox.html';
}
