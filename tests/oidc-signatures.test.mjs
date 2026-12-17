import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {exchangeIdentity} from '../server-preparation/oidc-client.js';

// No real provider, credentials or network: exercise the actual OIDC library
// with signed, synthetic tokens and locally supplied discovery/JWKS responses.
const issuer='https://identity.example.test';
const env={OIDC_ISSUER:issuer,OIDC_AUTHORIZATION_ENDPOINT:issuer+'/authorize',
 OIDC_CLIENT_ID:'fictional-client',OIDC_CLIENT_SECRET:'fictional-secret',
 OIDC_REDIRECT_URI:'https://staging.example.test/api/auth-callback'};
const state='s'.repeat(64),nonce='n'.repeat(64),verifier='v'.repeat(64);
const args={code:'fictional-code',state,nonce,verifier,
 callbackUrl:env.OIDC_REDIRECT_URI+'?code=fictional-code&state='+state};
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const otherKey=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey;
const jwk={...publicKey.export({format:'jwk'}),kid:'test-key',use:'sig',alg:'RS256'};
const metadata={issuer,authorization_endpoint:env.OIDC_AUTHORIZATION_ENDPOINT,
 token_endpoint:issuer+'/token',jwks_uri:issuer+'/jwks',
 response_types_supported:['code'],subject_types_supported:['public'],
 id_token_signing_alg_values_supported:['RS256'],
 token_endpoint_auth_methods_supported:['client_secret_post'],
 code_challenge_methods_supported:['S256']};
const json=value=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
function makeToken(claims,key){
 const data=encode({alg:'RS256',typ:'JWT',kid:jwk.kid})+'.'+encode(claims);
 return data+'.'+sign('RSA-SHA256',Buffer.from(data),key).toString('base64url');
}
test('actual OIDC exchange checks signed tokens, claims and endpoint binding',async t=>{
 let token,discovery={...metadata},tokenRequests=0,jwksRequests=0;
 t.mock.method(globalThis,'fetch',async (input,init)=>{
  const url=new URL(input instanceof Request?input.url:input);
  assert.equal(url.origin,issuer,'Unexpected network destination');
  if(url.pathname==='/.well-known/openid-configuration')return json(discovery);
  if(url.pathname==='/jwks'){jwksRequests++;return json({keys:[jwk]});}
  if(url.pathname==='/token'){
   tokenRequests++;
   const body=new URLSearchParams(init?.body??(input instanceof Request?await input.text():''));
   assert.equal(body.get('code'),args.code);
   assert.equal(body.get('code_verifier'),verifier);
   assert.equal(body.get('redirect_uri'),env.OIDC_REDIRECT_URI);
   return json({access_token:'fictional-access-token',token_type:'Bearer',expires_in:300,id_token:token});
  }
  throw Error('Unexpected fictional endpoint');
 });
 const now=Math.floor(Date.now()/1000);
 const base={iss:issuer,sub:'fictional-subject',aud:env.OIDC_CLIENT_ID,iat:now,exp:now+300,
 nonce,email:'fictional@example.test',email_verified:true};
 token=makeToken(base,privateKey);
 assert.deepEqual(await exchangeIdentity(env,args),{issuer,subject:'fictional-subject',email:'fictional@example.test',emailVerified:true});
 assert.ok(jwksRequests>0,'The successful exchange must retrieve verification keys');
 for(const [name,overrides,key] of [
  ['forged signature',{},otherKey],
  ['wrong audience',{aud:'another-client'},privateKey],
  ['wrong issuer',{iss:'https://wrong.example.test'},privateKey],
  ['wrong nonce',{nonce:'incorrect-nonce'},privateKey],
  ['expired token',{iat:now-3600,exp:now-1800},privateKey],
  ['unverified email',{email_verified:false},privateKey]
 ]){
  token=makeToken({...base,...overrides},key);
  await assert.rejects(exchangeIdentity(env,args),name);
 }
 token=makeToken(base,privateKey);
 const before=tokenRequests;
 await assert.rejects(exchangeIdentity(env,{...args,callbackUrl:env.OIDC_REDIRECT_URI+'?code=fictional-code&state=wrong'}),'wrong callback state');
 assert.equal(tokenRequests,before,'Wrong state must fail before exchange');
 discovery={...metadata,authorization_endpoint:issuer+'/different'};
 await assert.rejects(exchangeIdentity(env,args),'mismatched configured authorization endpoint');
 assert.equal(tokenRequests,before,'Provider endpoint mismatch must fail before exchange');
});
