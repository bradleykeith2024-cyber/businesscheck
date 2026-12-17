import * as oidc from 'openid-client';

export async function exchangeIdentity(env,{code,verifier,nonce,state,callbackUrl}){
 const issuer=new URL(env.OIDC_ISSUER);
 const redirect=new URL(env.OIDC_REDIRECT_URI);
 if(issuer.protocol!=='https:'||redirect.protocol!=='https:'||!env.OIDC_CLIENT_ID||!env.OIDC_CLIENT_SECRET)throw Error('Invalid identity configuration');
 const config=await oidc.discovery(issuer,env.OIDC_CLIENT_ID,env.OIDC_CLIENT_SECRET,undefined,{execute:[oidc.enableNonRepudiationChecks]});
 if(config.serverMetadata().issuer!==issuer.href && config.serverMetadata().issuer!==env.OIDC_ISSUER)throw Error('Issuer mismatch');
 if(config.serverMetadata().authorization_endpoint!==env.OIDC_AUTHORIZATION_ENDPOINT)throw Error('Authorization endpoint mismatch');
 const callback=new URL(callbackUrl);
 if(callback.origin!==redirect.origin||callback.pathname!==redirect.pathname||callback.searchParams.get('code')!==code)throw Error('Callback mismatch');
 const tokens=await oidc.authorizationCodeGrant(config,callback,{pkceCodeVerifier:verifier,expectedNonce:nonce,expectedState:state,idTokenExpected:true});
 const claims=tokens.claims();
 if(!claims||claims.email_verified!==true||typeof claims.email!=='string'||typeof claims.sub!=='string')throw Error('Verified identity required');
 return {issuer:claims.iss,subject:claims.sub,email:claims.email,emailVerified:true};
}
